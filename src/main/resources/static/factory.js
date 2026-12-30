// 요청 현황판: 요청 하나하나가 지금 어느 단계에 있는지 실시간으로 보여 준다.
//
//   ① 보내는 쪽 → ② 연결 → ③ 이벤트 루프 → ④ 1초를 기다리는 곳 → ⑤ 완료
//   그 아래: 타임라인(canvas) + 요청별 표
//
// 서버(MonitorHub)가 단계마다 사건을 방송하고, 이 파일이 그 사건을 받아 불을 켠다.
// 방송은 실험용 스레드와 분리된 전용 포트로 오기 때문에, 실험이 스레드를 멈춰도 현황판은 계속
// 움직인다.
// nav.js(Lab)가 먼저 로드되어 있어야 한다.
const Factory = (() => {
  // ── 1. 방송 듣기: 현황판이 있는 페이지에서만 연결 하나 ─────────────────────────
  const boards = new Set();
  const status = { text: '현황판 연결 중…', cls: '', link: null };

  function setStatus(text, cls, link) {
    Object.assign(status, { text, cls, link });
    boards.forEach(b => b.renderStatus());
  }

  const connect = () =>
    Lab.info
      .then(info => {
        const https = location.protocol === 'https:';
        // HTTPS 페이지는 HTTPS 방송만 들을 수 있다(혼합 콘텐츠 차단). 그래서 방송 포트가 두 개다
        const port = https ? info.monitorTlsPort : info.monitorPort;
        if (!port) return setStatus('현황판 방송이 꺼져 있음 (서버 로그 확인)', 'err');
        const url = Lab.urlFor(location.protocol, port, '/stream');
        const es = new EventSource(url);
        es.onopen = () => setStatus('● 현황판 연결됨 (전용 스레드로 방송)', 'on');
        es.onerror = () => setStatus('현황판 연결 끊김 — 재연결 중', 'err', https ? url : null);
        es.onmessage = e => {
          let ev;
          try {
            ev = JSON.parse(e.data);
          } catch (err) {
            return;
          }
          boards.forEach(b => b.onEvent(ev));
        };
      })
      .catch(() => setStatus('서버 정보를 받지 못함', 'err'));

  // ── 2. 도우미 ───────────────────────────────────────────
  // 요청을 받는 스레드인가? 이벤트 루프(reactor-http-epoll-N 등) 또는 톰캣
  // 스레드(http-nio-…-exec-N, tomcat-handler-N)
  const isReceiver = name => /^(reactor-http|http-nio|tomcat-handler)/.test(name || '');
  const short = name =>
    (name || '?').replace(/^reactor-http-|^http-nio-.*-(?=exec-)|^tomcat-(?=handler-)/, '');
  // 요청을 받는 스레드의 종류. size: 미리 그려 둘 자리 수, others:
  // 한 스레드가 멈췄을 때 다른 요청에 생기는 일
  const EVENT_LOOP = {
    name: '이벤트 루프',
    size: 2,
    others: '이 스레드가 맡은 다른 요청도 기다린다',
  };
  // 숫자로 끝나는 스레드 이름 뒤의 조사: 1(일)·3·6·7·8·0은 '이', 2(이)·4·5·9는 '가'
  const iga = name => (/[2459]$/.test(name) ? '가' : '이');
  // 브라우저가 응답을 다 받은 시각, 없으면 서버가 끝낸 시각
  const endOf = row => row.client ?? row.done;
  const SEGMENT = {
    recv: '받기·응답 만들기',
    block: '스레드 멈춤',
    wait: '타이머로 기다림',
    offl: '다른 스레드가 기다림',
  };
  const letter = k => (k < 26 ? String.fromCharCode(65 + k) : 'Z' + (k - 25));
  const esc = s =>
    String(s).replace(
      /[&<>"]/g,
      c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c],
    );

  const TEMPLATE = `
    <div class="fhead">
      <b>요청 현황판</b>
      <span class="ftitle">실험을 실행하면 요청 흐름이 표시됩니다</span>
      <span class="fstatus"></span>
      <span class="fclock">0.00초</span>
    </div>
    <div class="flow">
      <div class="st" data-st="sent">
        <h4>① <span class="sender">브라우저</span></h4>
        <small class="senthint">보냈지만 서버가 아직 읽지 않은 요청</small>
        <div class="tokens"></div>
      </div>
      <div class="arrow">▶</div>
      <div class="st">
        <h4>② 연결 <span class="cproto"></span></h4>
        <small>클라이언트 포트 번호가 다르면 다른 연결</small>
        <div class="conns"></div>
      </div>
      <div class="arrow">▶</div>
      <div class="st">
        <h4>③ <span class="pool"></span></h4>
        <small>초록: 일하는 중 / 빨강: 멈춤</small>
        <div class="threads"></div>
      </div>
      <div class="arrow">▶</div>
      <div class="st">
        <h4>④ 1초를 기다리는 곳</h4>
        <div class="sub" data-sub="block"><b class="pool"></b>
          <span class="d">요청을 받은 스레드가 멈춰서 기다림</span><div class="tokens"></div></div>
        <div class="sub" data-sub="wait"><b>타이머</b>
          <span class="d">멈춘 스레드 없이 기다림</span><div class="tokens"></div></div>
        <div class="sub" data-sub="offl"><b>boundedElastic</b>
          <span class="d">다른 스레드가 대신 멈춰서 기다림</span><div class="tokens"></div></div>
      </div>
      <div class="arrow">▶</div>
      <div class="st" data-st="done">
        <h4>⑤ 완료</h4>
        <small>응답이 도착한 요청</small>
        <div class="tokens"></div>
      </div>
    </div>
    <div class="legend">
      <span><span class="tok">#1</span> 아직 안 읽힘</span>
      <span><span class="tok recv">#1</span> <span class="pool"></span>가 받음</span>
      <span><span class="tok block">#1</span> <span class="pool"></span>를 멈춤</span>
      <span><span class="tok wait">#1</span> 타이머로 기다림</span>
      <span><span class="tok offl">#1</span> 다른 스레드가 기다림</span>
      <span><span class="tok done">#1</span> 완료</span>
    </div>
    <div class="fviz" hidden>
      <h4>타임라인</h4>
      <canvas class="ftime" tabindex="0" role="img"
        aria-label="위아래 화살표 키로 막대별 설명을 볼 수 있음. 요청별, 스레드별 시간 막대. 같은
        수치가 아래 표에 있음"></canvas>
      <h4>요청별 결과</h4>
      <div class="ftable"></div>
    </div>
    <div class="fsum"></div>
    <ol class="flog"></ol>`;

  // ── 3. 현황판 하나 ───────────────────────────────────────
  class Board {
    constructor(el) {
      this.el = el;
      el.classList.add('factory');
      el.innerHTML = TEMPLATE;
      this.$ = sel => el.querySelector(sel);
      this.run = null;
      this.pool = EVENT_LOOP;
      boards.add(this);
      this.renderStatus();
      this.reset();
      this.bindTimeline();
    }

    renderStatus() {
      const s = this.$('.fstatus');
      s.className = 'fstatus ' + status.cls;
      s.innerHTML =
        esc(status.text) +
        (status.link ? ` · <a href="${status.link}" target="_blank">인증서 수락하러 가기</a>` : '');
    }

    /** 실험 버튼이 있는 칸으로 현황판을 옮긴다 (페이지에 현황판은 하나) */
    mount(slot) {
      if (slot && this.el.parentElement !== slot) slot.appendChild(this.el);
    }

    reset() {
      this.tokens = new Map(); // 요청번호 → {el}
      this.conns = new Map(); // 클라이언트 포트 → {name, chips}
      this.threads = new Map(); // 스레드 이름 → {el, state, holder, since, count}
      this.received = []; // received 사건 모음 (요약용)
      this.protocol = null;
      this.rows = new Map(); // 요청번호 → 시간 기록 (타임라인·표용)
      this.$('.fviz').hidden = true;
      this.$('.ftable').innerHTML = '';
      this.$('.conns').innerHTML = '';
      this.$('.cproto').textContent = '';
      this.$('.threads').innerHTML = '';
      this.el.querySelectorAll('.tokens').forEach(t => (t.innerHTML = ''));
      this.$('.flog').innerHTML = '';
      this.$('.fsum').style.display = 'none';
      this.el.querySelectorAll('.pool').forEach(e => {
        e.textContent = this.pool.name;
      });
      this.ghosts = Array.from({ length: this.pool.size }, () =>
        this.addThreadCard(this.pool.name, true),
      );
    }

    /**
     * 새 실험 시작. 실행 ID를 돌려준다. 요청 주소에 ?run=ID&n=번호 를 붙여야 이 현황판에 나타난다.
     * clientSends=false 이면 보내는 쪽이 서버 안 클라이언트라서, 'sent' 사건이 올 때 토큰을 만든다.
     */
    begin({ title, count, sender = '브라우저', clientSends = true, pool = EVENT_LOOP }) {
      if (this.busy) throw new Error('다른 실험이 아직 진행 중입니다. 끝난 뒤에 눌러 주세요');
      this.busy = true;
      this.lockButtons(true);
      this.pool = pool;
      this.reset();
      this.run = Math.random().toString(36).slice(2, 8);
      this.count = count;
      this.doneCount = 0;
      // 방송이 응답보다 늦게 올 수 있다. 완료 방송이 다 오거나 0.5초가 지나면 결과를 정리한다
      const all = new Promise(ok => (this.allDone = ok));
      this.settled = () => Promise.race([all, new Promise(ok => setTimeout(ok, 500))]);
      this.start = performance.now();
      this.finished = false;
      this.$('.ftitle').textContent = title;
      this.sender = sender;
      this.clientSends = clientSends;
      this.$('.sender').textContent = sender;
      if (clientSends) {
        for (let n = 1; n <= count; n++) this.makeToken(n);
        this.log(`${sender}가 요청 ${count}개를 동시에 보냄`, 'blue');
      }
      // 방송이 없으면 서버 쪽 시각을 알 수 없어 그리지 않는다
      this.$('.fviz').hidden = status.cls !== 'on';
      this.tick(this.run);
      return this.run;
    }

    /**
     * 현황판은 페이지에 하나라서, 실험 하나가 도는 동안에는 페이지의 모든 실험 버튼을 잠근다.
     * (다른 칸의 실험을 누르면 진행 중인 현황판을 덮어써 결과가 섞이기 때문)
     */
    lockButtons(on) {
      if (on) {
        this.locked = [...document.querySelectorAll('section button')].filter(b => !b.disabled);
        this.locked.forEach(b => (b.disabled = true));
      } else {
        (this.locked || []).forEach(b => (b.disabled = false));
        this.locked = [];
      }
    }

    tick(run) {
      if (this.finished || run !== this.run) return; // 이전 실험의 시계는 멈춤
      this.$('.fclock').textContent = this.elapsed().toFixed(2) + '초';
      // 멈춘 이벤트 루프는 몇 초째 멈춰 있는지 계속 갱신
      const many = this.$('.threads').classList.contains('many');
      this.threads.forEach(t => {
        if (t.state !== 'blocked') return;
        const time = ((performance.now() - t.since) / 1000).toFixed(1) + '초';
        t.el.querySelector('.tstate').textContent = many
          ? `#${t.holder} ${time} 멈춤`
          : `#${t.holder} 때문에 ${time} 동안 멈춤 · 다른 요청을 못 받음`;
      });
      this.updateSentHint();
      this.drawTimeline(this.elapsed());
      requestAnimationFrame(() => this.tick(run));
    }

    elapsed() {
      return (performance.now() - this.start) / 1000;
    }

    log(text, color = '') {
      const li = document.createElement('li');
      li.className = color;
      li.innerHTML = `<span
        class="tm">${this.run ? this.elapsed().toFixed(2) + '초' : ''}</span>${text}`;
      const ol = this.$('.flog');
      ol.appendChild(li);
      ol.scrollTop = ol.scrollHeight;
    }

    makeToken(n) {
      const el = document.createElement('span');
      el.className = 'tok';
      el.textContent = '#' + n;
      this.$('[data-st="sent"] .tokens').appendChild(el);
      const t = { el };
      this.tokens.set(n, t);
      return t;
    }

    /** 토큰을 다른 칸으로 옮기고 색·꼬리말을 바꾼다 (옮길 때마다 번쩍임) */
    move(n, where, cls, note) {
      const t = this.tokens.get(n) || this.makeToken(n);
      t.el.className = 'tok ' + (cls || '');
      t.el.innerHTML = '#' + n + (note ? `<i>${esc(note)}</i>` : '');
      const box =
        where === 'done'
          ? this.$('[data-st="done"] .tokens')
          : where === 'sent'
            ? this.$('[data-st="sent"] .tokens')
            : this.$(`[data-sub="${where}"] .tokens`);
      box.appendChild(t.el);
      t.el.style.animation = 'none';
      void t.el.offsetWidth; // 애니메이션 다시 재생
      t.el.style.animation = '';
      this.relight();
    }

    /** 토큰이 있는 실행 위치 칸에 불을 켠다 */
    relight() {
      ['block', 'wait', 'offl'].forEach(k => {
        const sub = this.$(`[data-sub="${k}"]`);
        sub.classList.toggle('lit-' + k, sub.querySelector('.tokens').children.length > 0);
      });
      const sent = this.$('[data-st="sent"]');
      sent.classList.toggle('lit', sent.querySelector('.tokens').children.length > 0);
    }

    updateSentHint() {
      const waiting = this.$('[data-st="sent"] .tokens').children.length;
      const blocked = [...this.threads.values()].some(t => t.state === 'blocked');
      const hint = this.$('.senthint');
      if (!this.run || waiting === 0) {
        hint.textContent = '보냈지만 서버가 아직 읽지 않은 요청';
        hint.style.color = '';
      } else if (status.cls !== 'on') {
        hint.textContent = '현황판 방송이 연결되지 않아 서버가 읽었는지 알 수 없음';
        hint.style.color = '';
      } else if (blocked) {
        hint.textContent = `${waiting}개가 기다리는 중 · ${this.pool.name}가 멈춰서 읽지 못함`;
        hint.style.color = 'var(--block)';
      } else {
        hint.textContent = `${waiting}개가 읽히기를 기다리는 중`;
        hint.style.color = '';
      }
    }

    addThreadCard(label, ghost) {
      const el = document.createElement('div');
      el.className = 'thr' + (ghost ? ' ghost' : '');
      el.innerHTML = `<span class="tcount"></span><span class="lamp"></span><span
        class="tname">${esc(label)}</span><div
        class="tstate">${ghost ? '아직 받은 요청 없음' : '쉬는 중'}</div>`;
      const box = this.$('.threads');
      box.appendChild(el);
      box.classList.toggle('many', box.children.length > 4); // 많으면 카드를 한 줄로 줄인다
      return el;
    }

    /** 이벤트 루프 카드. 처음 보는 이름이면 빈 자리(유령 카드)를 채운다 */
    thread(name) {
      let t = this.threads.get(name);
      if (!t) {
        const ghost = this.ghosts.shift();
        const el = ghost || this.addThreadCard(name, false);
        el.classList.remove('ghost');
        el.querySelector('.tname').textContent = short(name);
        t = { el, state: 'idle', holder: null, since: 0, count: 0 };
        this.threads.set(name, t);
      }
      return t;
    }

    setThread(t, state, text) {
      t.state = state;
      t.el.className = 'thr ' + (state === 'idle' ? '' : state);
      t.el.querySelector('.tstate').textContent = text;
    }

    /** 잠깐 초록불을 켰다가 끈다 (요청을 받거나 넘겨주는 짧은 일) */
    flash(t, text, after) {
      this.setThread(t, 'busy', text);
      clearTimeout(t.timer);
      t.timer = setTimeout(() => {
        if (t.state === 'busy') this.setThread(t, 'idle', after || '쉬는 중');
      }, 450);
    }

    connection(port, protocol) {
      let c = this.conns.get(port);
      if (!c) {
        const name = '연결 ' + letter(this.conns.size);
        this.$('.cproto').textContent = '· ' + protocol;
        const el = document.createElement('div');
        el.className = 'conn';
        el.title = `${protocol} · 클라이언트 포트 ${port}`;
        el.innerHTML = `<span class="cname">${name}</span><span class="cport">:${port}</span><span
          class="chips"></span>`;
        this.$('.conns').appendChild(el);
        c = { name, chips: el.querySelector('.chips') };
        this.conns.set(port, c);
        this.log(
          `<b>${name}</b> 새로 열림 · ${esc(protocol)} · 클라이언트 포트 ${port} · 지금까지
            ${this.conns.size}개`,
          'violet',
        );
      }
      return c;
    }

    // ── 서버가 보낸 사건 처리 ──
    onEvent(ev) {
      if (!this.run || ev.run !== this.run) return;
      const n = ev.n;
      const who = short(ev.thread);
      this.trace(ev);
      switch (ev.stage) {
        case 'sent': // 서버 안 클라이언트가 보냄
          this.makeToken(n);
          this.log(`#${n} ${this.sender}가 요청을 보냄`, 'blue');
          break;

        case 'received': {
          this.protocol = this.protocol || ev.protocol;
          this.received.push(ev);
          const c = this.connection(ev.clientPort, ev.protocol);
          const chip = document.createElement('span');
          chip.className = 'chip';
          chip.textContent = '#' + n;
          c.chips.appendChild(chip);
          this.move(n, 'sent', 'recv', c.name);
          if (isReceiver(ev.thread)) {
            const t = this.thread(ev.thread);
            t.count++;
            t.el.querySelector('.tcount').textContent = `요청 ${t.count}개`;
            this.flash(t, `#${n} 받는 중`);
          }
          this.log(`#${n} <b>${esc(who)}</b>${iga(who)} ${c.name}에서 요청을 받음`, 'blue');
          break;
        }

        case 'blocking':
          if (isReceiver(ev.thread)) {
            const t = this.thread(ev.thread);
            clearTimeout(t.timer);
            t.holder = n;
            t.since = performance.now();
            this.setThread(t, 'blocked', `#${n} 때문에 멈춤`);
            this.move(n, 'block', 'block', who);
            this.log(
              `#${n} <b>${esc(who)}</b>${iga(who)} 1초 동안 멈춤 · ${this.pool.others}`,
              'red',
            );
          } else {
            this.move(n, 'offl', 'offl', who);
            this.log(
              `#${n} <b>${esc(who)}</b>${iga(who)} 대신 1초 멈춤 · 이벤트 루프는 다른 요청을 받음`,
              'violet',
            );
          }
          break;

        case 'blocking-done':
          if (isReceiver(ev.thread)) {
            const t = this.thread(ev.thread);
            if (t.holder === n) {
              t.holder = null;
              this.flash(t, `#${n} 응답 만드는 중`);
            }
            this.log(`#${n} 1초가 지나 ${esc(who)}${iga(who)} 다시 일함`, 'green');
          } else {
            this.log(`#${n} ${esc(who)}${iga(who)} 작업을 끝냄`, 'green');
          }
          break;

        case 'waiting':
          this.move(n, 'wait', 'wait', '1초 타이머');
          if (isReceiver(ev.thread)) this.flash(this.thread(ev.thread), `#${n} 타이머만 등록`);
          this.log(
            `#${n} <b>${esc(who)}</b>${iga(who)} 1초 타이머만 등록하고 바로 다음 요청을 받음`,
            'amber',
          );
          break;

        case 'resumed':
          this.move(n, 'wait', 'recv', who);
          this.log(`#${n} 1초가 지나 <b>${esc(who)}</b>${iga(who)} 남은 처리를 실행`, 'green');
          break;

        case 'done':
          this.move(n, 'done', 'done', '✓');
          if (++this.doneCount === this.count) {
            this.log(`요청 ${this.count}개가 모두 끝남`, 'green');
            this.allDone();
          }
          break;
      }
    }

    // ── 타임라인·표 ──
    row(n) {
      if (!this.rows.has(n)) this.rows.set(n, { n, sent: 0, segs: [], loop: '', worker: '' });
      return this.rows.get(n);
    }

    /** 사건이 도착한 시각으로 요청별 구간을 기록한다 (시계는 현황판 시계 하나만 씀) */
    trace(ev) {
      const now = this.elapsed();
      const row = this.row(ev.n);
      const last = row.segs[row.segs.length - 1];
      const next = kind => {
        if (last && last.to == null) last.to = now;
        if (kind) row.segs.push({ kind, from: now, to: null, thread: ev.thread });
      };
      switch (ev.stage) {
        case 'sent':
          row.sent = now;
          break;
        case 'received':
          row.received = now;
          row.loop = ev.thread;
          row.port = ev.clientPort;
          next('recv');
          break;
        case 'blocking':
          row.worker = ev.thread;
          next(isReceiver(ev.thread) ? 'block' : 'offl');
          break;
        case 'waiting':
          next('wait');
          break;
        case 'resumed':
          row.worker = ev.thread;
          next('recv');
          break;
        case 'blocking-done':
          next('recv');
          break;
        case 'done':
          next(null);
          row.done = now;
          break;
      }
    }

    /** 위: 요청마다 한 줄. 아래: 이벤트 루프마다 한 줄(블로킹으로 점유된 구간) */
    drawTimeline(now) {
      const cv = this.$('.ftime');
      const W = cv.clientWidth;
      if (!W) return;
      this.now = now;
      const LEFT = 84,
        RIGHT = 14,
        ROW = 20,
        TOP = 22,
        GAP = 14;
      const loops = [...this.threads.keys()].sort((a, b) =>
        a.localeCompare(b, 'en', { numeric: true }),
      );
      while (loops.length < this.pool.size) loops.push(null);
      const count = this.count || 0;
      const HGT = TOP + count * ROW + GAP + loops.length * ROW + 6;
      const dpr = window.devicePixelRatio || 1;
      if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(HGT * dpr)) {
        cv.style.height = HGT + 'px';
        cv.width = Math.round(W * dpr);
        cv.height = Math.round(HGT * dpr);
      }
      const css = getComputedStyle(this.el);
      const color = k => css.getPropertyValue('--' + k).trim();
      const g = cv.getContext('2d');
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, HGT);
      g.font = '12px ui-monospace, monospace';
      g.textBaseline = 'middle';
      const max = Math.max(1.5, Math.ceil(now * 2 + 0.2) / 2);
      const x = s => LEFT + ((W - LEFT - RIGHT) * s) / max;
      this.view = { LEFT, RIGHT, ROW, TOP, GAP, W, max, count, loops };
      const hot = this.hover ? this.hitRow(this.hover.y) : -1;
      if (hot >= 0) {
        g.fillStyle = color('surface-2');
        g.fillRect(0, this.rowTop(hot), W, ROW);
      }

      // 시간 눈금
      for (let s = 0; s <= max; s += max > 4 ? 1 : 0.5) {
        g.fillStyle = color('border');
        g.fillRect(Math.round(x(s)), TOP - 6, 1, HGT - TOP);
        g.fillStyle = color('muted');
        g.textAlign = 'center';
        g.fillText(s + '초', Math.min(x(s), W - 14), 8);
      }
      g.textAlign = 'left';
      const bar = (y, from, to, fill, text) => {
        const w = Math.max(2, x(to) - x(from));
        g.fillStyle = fill;
        g.fillRect(x(from), y + 3, w, ROW - 6);
        if (text && w > g.measureText(text).width + 8) {
          g.fillStyle = color('on-color');
          g.fillText(text, x(from) + 4, y + ROW / 2);
        }
      };

      for (let n = 1; n <= count; n++) {
        const y = TOP + (n - 1) * ROW;
        const row = this.rows.get(n);
        const conn = row && this.conns.get(row.port);
        g.fillStyle = color('text');
        g.fillText(`#${n}${conn ? ' ' + conn.name : ''}`, 4, y + ROW / 2);
        if (!row && !this.clientSends) continue; // 서버가 아직 보내지 않은 요청
        const sent = row ? row.sent : 0;
        const read = row ? (row.received ?? row.client ?? now) : now;
        if (read - sent > 0.03) bar(y, sent, read, color('border-strong'));
        if (!row) continue;
        row.segs.forEach(s =>
          bar(y, s.from, s.to ?? now, color(s.kind), s.kind === 'recv' ? '' : SEGMENT[s.kind]),
        );
        const end = endOf(row);
        // 핸들러는 끝났지만 루프가 막혀 응답이 늦게 도착한 구간
        if (row.done != null && end - row.done > 0.03)
          bar(y, row.done, end, color('border-strong'));
        if (end != null)
          bar(
            y,
            Math.max(sent, end),
            Math.max(sent, end) + 0.001,
            color(row.failed ? 'block' : 'done'),
          );
      }

      loops.forEach((name, k) => {
        const y = TOP + count * ROW + GAP + k * ROW;
        g.fillStyle = color('muted');
        g.fillText(name ? short(name) : '쉬는 스레드', 4, y + ROW / 2);
        g.fillStyle = color('surface-2');
        g.fillRect(x(0), y + 3, x(now) - x(0), ROW - 6);
        if (!name) return;
        this.rows.forEach(row =>
          row.segs.forEach(s => {
            if (s.thread !== name || s.kind === 'wait') return;
            const to = s.to ?? now;
            bar(y, s.from, to, color(s.kind === 'block' ? 'block' : 'done'), '#' + row.n);
          }),
        );
      });
      if (this.hover) this.showTip(); // 실험이 도는 동안에도 숫자가 따라 바뀐다
    }

    // ── 타임라인 툴팁 ──
    /** 몇 번째 줄의 위쪽 y. 요청 줄이 먼저, 그 아래가 이벤트 루프 줄 */
    rowTop(k) {
      const v = this.view;
      return v.TOP + k * v.ROW + (k >= v.count ? v.GAP : 0);
    }

    hitRow(y) {
      const v = this.view;
      for (let k = 0; k < v.count + v.loops.length; k++) {
        if (y >= this.rowTop(k) && y < this.rowTop(k) + v.ROW) return k;
      }
      return -1;
    }

    bindTimeline() {
      const cv = this.$('.ftime');
      const redraw = () => {
        if (this.finished && this.now != null) this.drawTimeline(this.now);
      };
      const leave = () => {
        if (Tip.owns(cv)) Tip.hide();
      };
      // 실험이 끝난 뒤 창 크기가 바뀌면 새 폭에 맞춰 다시 그린다
      new ResizeObserver(redraw).observe(cv);
      const at = e => {
        if (!this.view) return;
        const r = cv.getBoundingClientRect();
        this.hover = { x: e.clientX - r.left - cv.clientLeft, y: e.clientY - r.top - cv.clientTop };
        redraw(); // 도는 중이면 다음 프레임이 그린다
      };
      cv.addEventListener('pointermove', at);
      cv.addEventListener('pointerdown', at);
      cv.addEventListener('pointerleave', e => {
        if (e.pointerType !== 'touch') leave();
      });
      cv.addEventListener('blur', leave);
      cv.addEventListener('keydown', e => {
        const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
        if (!step || !this.view) return;
        e.preventDefault();
        const last = this.view.count + this.view.loops.length - 1;
        const k = this.hover ? Math.min(last, Math.max(0, this.hitRow(this.hover.y) + step)) : 0;
        // 키보드는 줄 전체를 고른다
        this.hover = { x: null, y: this.rowTop(k) + this.view.ROW / 2 };
        redraw();
      });
    }

    /** 이 이벤트 루프를 from~to 사이에 멈춰 세운 다른 요청 번호들 */
    blockers(loop, from, to, self) {
      const list = [];
      this.rows.forEach(row =>
        row.segs.forEach(s => {
          if (
            row.n !== self &&
            s.kind === 'block' &&
            s.thread === loop &&
            Math.min(to, s.to ?? this.now) - Math.max(from, s.from) > 0.03
          )
            list.push('#' + row.n);
        }),
      );
      return list;
    }

    /** 요청 하나의 구간 목록: 아직 안 읽힘 → 처리 구간들 → 응답이 도착하기까지 */
    parts(row) {
      const now = this.now;
      const list = [];
      const read = row.received ?? row.client ?? now;
      if (read - row.sent > 0.001)
        list.push({
          kind: 'unread',
          name: '서버가 읽기까지',
          color: 'border-strong',
          from: row.sent,
          to: read,
        });
      row.segs.forEach(s =>
        list.push({
          kind: s.kind,
          name: SEGMENT[s.kind],
          color: s.kind,
          from: s.from,
          to: s.to ?? now,
          thread: s.thread,
        }),
      );
      const end = endOf(row);
      if (row.done != null && end - row.done > 0.001)
        list.push({
          kind: 'late',
          name: '응답이 도착하기까지',
          color: 'border-strong',
          from: row.done,
          to: end,
        });
      return list;
    }

    why(part, row) {
      const loop = short(row.loop);
      const by =
        part.kind === 'unread' || part.kind === 'late'
          ? this.blockers(row.loop, part.from, part.to, row.n)
          : [];
      const long = part.to - part.from > 0.1;
      switch (part.kind) {
        case 'unread':
          if (by.length)
            return `${loop} 스레드가 ${by.join(', ')} 때문에 멈춰 있어 이 요청을 읽지 못했다.`;
          return long
            ? '이 시간에 이벤트 루프는 멈춰 있지 않았다. 브라우저가 늦게 보냈는지는 네트워크 ' +
                '바의 "보내기 전 대기"에서 확인한다.'
            : '브라우저가 보낸 요청이 서버에 도착해 읽히기까지의 시간이다.';
        case 'block':
          return `${short(part.thread)} 스레드가 멈춰 있다. ${this.pool.others}.`;
        case 'wait':
          return '타이머만 등록해 두었다. 멈춰 있는 스레드가 없다.';
        case 'offl':
          return `${short(part.thread)} 스레드가 대신 멈춰 있다. 이벤트 루프는 다른 요청을 받는다.`;
        case 'late':
          if (by.length)
            return `처리는 끝났지만 ${loop} 스레드가 ${by.join(', ')} 때문에 ` +
        '멈춰 있어 응답을 보내지 못했다.';
          return '처리가 끝난 뒤 브라우저가 응답을 다 받기까지의 시간이다.';
        default:
          return `${short(part.thread)} 스레드가 요청을 받거나 응답을 만드는 구간이다.`;
      }
    }

    tipData(k) {
      const v = this.view;
      const sec =
        this.hover.x == null ? null : ((this.hover.x - v.LEFT) / (v.W - v.LEFT - v.RIGHT)) * v.max;
      const slack = (3 / (v.W - v.LEFT - v.RIGHT)) * v.max; // 아주 짧은 막대도 3px 안이면 고른다
      const pick = list =>
        sec == null
          ? null
          : list.find(p => sec >= p.from && sec <= p.to) ||
            list.find(p => sec >= p.from - slack && sec <= p.to + slack);
      const span = p => `${p.from.toFixed(2)} → ${p.to.toFixed(2)}초 (${Tip.time(p.to - p.from)})`;

      if (k < v.count) {
        const row = this.rows.get(k + 1);
        if (!row)
          return {
            title: `#${k + 1}`,
            rows: [],
            notes: [
              this.clientSends
                ? '서버가 아직 이 요청을 읽지 않았다.'
                : '아직 보내지 않은 요청이다.',
            ],
          };
        const list = this.parts(row);
        const on = pick(list);
        const conn = this.conns.get(row.port);
        const end = endOf(row);
        const rows = list.map(p => [p.name, span(p), p.color, p === on]);
        if (end != null) rows.push(['전체', Tip.time(end - row.sent)]);
        // 가리킨 구간을 설명하고, 구간 밖이면 가장 긴 구간을 설명한다
        const main = on || list.slice().sort((a, b) => b.to - b.from - (a.to - a.from))[0];
        return {
          title: [`#${row.n}`, conn && conn.name, row.loop && short(row.loop)]
            .filter(Boolean)
            .join(' · '),
          rows,
          notes: row.failed
            ? ['요청이 실패했다.']
            : main && row.loop
              ? [this.why(main, row)]
              : ['서버가 아직 이 요청을 읽지 않았다.'],
        };
      }

      const name = v.loops[k - v.count];
      if (!name)
        return {
          title: '쉬는 ' + this.pool.name,
          rows: [],
          notes: ['이번 실험에서 요청을 하나도 받지 않았다.'],
        };
      const list = [];
      this.rows.forEach(row =>
        row.segs.forEach(s => {
          if (s.thread === name && s.kind !== 'wait')
            list.push({ n: row.n, kind: s.kind, from: s.from, to: s.to ?? this.now });
        }),
      );
      const on = pick(list);
      const stop = list.filter(p => p.kind === 'block');
      const total = stop.reduce((a, p) => a + p.to - p.from, 0);
      const rows = [
        ['받은 요청', this.threads.get(name).count + '개'],
        ['멈춰 있던 시간', Tip.time(total), total ? 'block' : null, false],
      ];
      if (on)
        rows.push([
          `#${on.n} ${on.kind === 'block' ? '때문에 멈춤' : '처리'}`,
          span(on),
          on.kind === 'block' ? 'block' : 'done',
          true,
        ]);
      return {
        title: `${this.pool.name} ${short(name)}`,
        rows,
        notes: [
          on && on.kind === 'block'
            ? '이 시간 동안 이 스레드가 맡은 다른 요청은 읽히지 않는다.'
            : on
              ? '요청을 받거나 응답을 만드는 짧은 작업이다.'
              : sec == null
                ? total
                  ? '멈춰 있는 동안에는 다른 요청을 받지 못했다.'
                  : '한 번도 멈추지 않았다.'
                : '이때는 할 일이 없어 쉬고 있었다. 새 요청이 오면 바로 받을 수 있다.',
        ],
      };
    }

    showTip() {
      const cv = this.$('.ftime');
      const k = this.hitRow(this.hover.y);
      if (k < 0) {
        this.hover = null;
        if (Tip.owns(cv)) Tip.hide();
        return;
      }
      const r = cv.getBoundingClientRect();
      const x = this.hover.x == null ? this.view.LEFT + 40 : this.hover.x;
      Tip.show(
        r.left + x,
        r.top + (this.hover.x == null ? this.rowTop(k) + this.view.ROW / 2 : this.hover.y),
        this.tipData(k),
        cv,
        () => {
          this.hover = null;
          if (this.finished) this.drawTimeline(this.now);
        },
      );
    }

    renderTable() {
      const box = this.$('.ftable');
      box.innerHTML = '';
      const sec = v => (v == null ? '-' : v.toFixed(2) + '초');
      [...this.rows.values()]
        .sort((a, b) => a.n - b.n)
        .forEach(row => {
          const conn = this.conns.get(row.port);
          const end = endOf(row);
          Lab.record(
            box,
            ['요청', '연결', this.pool.name, '실행 스레드', '서버가 읽기까지', '응답까지', '결과'],
            [
              '#' + row.n,
              conn ? conn.name.replace('연결 ', '') : '-',
              row.loop ? short(row.loop) : '-',
              row.worker ? short(row.worker) : '-',
              row.received == null ? '-' : sec(Math.max(0, row.received - row.sent)),
              end == null ? '-' : sec(end - row.sent),
              row.failed ? '실패' : end == null ? '미완료' : '완료',
            ],
          );
        });
    }

    /** 브라우저가 응답을 다 받았을 때 (서버 방송이 늦게 와도 완료로 표시) */
    clientDone(n, ok) {
      const row = this.row(n);
      row.client = this.elapsed();
      row.failed = !ok;
      const t = this.tokens.get(n);
      if (!t) return;
      if (!ok) {
        this.move(n, 'done', 'block', '실패');
        this.log(`#${n} 요청 실패`, 'red');
      } else if (!t.el.classList.contains('done')) {
        this.move(n, 'done', 'done', '✓');
      }
    }

    /** 실험 끝: 시계를 멈추고 요약을 보여 준다. 요약 객체를 돌려준다 */
    finish(extra, measured) {
      this.finished = true;
      this.busy = false;
      this.lockButtons(false);
      const total = measured != null ? measured : this.elapsed();
      this.$('.fclock').textContent = total.toFixed(2) + '초';
      const heard = this.received.length > 0;
      this.$('.fviz').hidden = !heard;
      this.drawTimeline(total);
      this.renderTable();
      const perThread = {};
      this.received.forEach(
        ev => (perThread[short(ev.thread)] = (perThread[short(ev.thread)] || 0) + 1),
      );
      const summary = {
        total,
        connections: heard ? this.conns.size : null, // 방송을 하나도 못 받았으면 셀 수 없다
        protocol: this.protocol || '?',
        perThread,
      };
      // 끝까지 한 번도 쓰이지 않은 이벤트 루프는 유휴로 표시 (한쪽만 바빴다는 것이 한눈에 보이게)
      this.ghosts.forEach(g => {
        g.querySelector('.tname').textContent = '다른 ' + this.pool.name;
        g.querySelector('.tstate').textContent = heard
          ? '실험 내내 쉬었음 · 받은 요청 0개'
          : '알 수 없음';
      });
      const threadText =
        Object.entries(perThread)
          .map(([k, v]) => `${k} ${v}개`)
          .join(', ') || '없음';
      const box = this.$('.fsum');
      box.style.display = 'block';
      box.textContent =
        `전체 ${total.toFixed(1)}초 · ` +
        (heard
          ? `프로토콜 ${summary.protocol} · 연결 ${summary.connections}개 ` +
          `· ${this.pool.name}별 받은 요청: ${threadText}`
          : status.cls === 'on'
            ? '서버가 받은 요청 없음'
            : '현황판 방송을 받지 못해 연결과 이벤트 루프는 알 수 없음') +
        (extra ? '\n' + extra : '');
      return summary;
    }
  }

  // ── 4. 요청 여러 개를 동시에 보내고 현황판에 그리기 ─────────────
  /**
   * url 로 count개 요청을 동시에 보낸다. 각 요청 주소에 run·n 꼬리표를 붙여 현황판에 나타나게 한다.
   * 돌려주는 값: { failed: [메시지], summary }
   */
  async function burst(board, { title, url, count }) {
    const run = board.begin({ title, count });
    const t0 = performance.now();
    const failed = [];
    await Promise.all(
      Array.from({ length: count }, (_, k) => k + 1).map(async n => {
        const sep = url.includes('?') ? '&' : '?';
        try {
          const res = await fetch(`${url}${sep}run=${run}&n=${n}`, { cache: 'no-store' });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          await res.json();
          board.clientDone(n, true);
        } catch (e) {
          failed.push(`#${n}: ${e.message}`);
          board.clientDone(n, false);
        }
      }),
    );
    const total = (performance.now() - t0) / 1000;
    await board.settled();
    const summary = board.finish(
      failed.length
        ? `⚠ 실패 ${failed.length}개 (${failed[0]}). ` +
          "다른 포트라면 위 '준비 점검'에서 인증서를 수락했는지 확인하세요."
        : '',
      total,
    );
    return { failed, summary };
  }

  /**
   * 서버 안의 클라이언트가 요청 count개를 보내는 실험. 브라우저는 url을 한 번만 부른다.
   * url의 응답에는 elapsedMs가 있어야 한다. note(응답)은 요약에 덧붙일 말
   */
  async function remote(board, { title, url, count, sender, note, pool }) {
    const run = board.begin({ title, count, sender, pool, clientSends: false });
    try {
      const res = await fetch(`${url}${url.includes('?') ? '&' : '?'}run=${run}`, {
        cache: 'no-store',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} (서버 로그 확인)`);
      const body = await res.json();
      await board.settled();
      return { body, failed: [], summary: board.finish(note(body), body.elapsedMs / 1000) };
    } catch (e) {
      board.finish('⚠ ' + e.message);
      throw e;
    }
  }

  /** 실험별 실행 기록 표에 한 줄 추가 (현황판은 다음 실행 때 지워지므로 비교용으로 남긴다) */
  function history(box, title, summary, error) {
    Lab.record(
      box,
      ['실험', '모두 끝난 시간', '연결 수', '이벤트 루프별 받은 요청', '결과'],
      [
        title,
        summary ? summary.total.toFixed(1) + '초' : '-',
        summary && summary.connections != null ? summary.connections + '개' : '-',
        summary
          ? Object.entries(summary.perThread)
              .map(([k, v]) => `${k}: ${v}`)
              .join(' / ') || '-'
          : '-',
        error ? '실패 · ' + error : '성공',
      ],
    );
  }

  // ── 5. 페이지의 현황판 ─────────────────────────────────────
  // 현황판은 페이지에 하나. 실험 버튼을 누르면 그 실험 칸의 .board-slot으로 옮겨 온다
  let page = null;
  document.addEventListener('DOMContentLoaded', () => {
    const slot = document.querySelector('.board-slot');
    if (!slot) return;
    connect();
    page = new Board(document.createElement('div'));
    page.mount(slot);
  });

  /**
   * 실험 버튼 하나를 실행하고 결과를 out 칸의 표에 남긴다. 도는 동안 버튼은 현황판이 잠근다.
   * sender를 주면 서버가 요청을 보내는 실험(remote), 없으면 브라우저가 보내는 실험(burst)이다.
   * pool은 요청을 받는 스레드가 이벤트 루프가 아닐 때만 준다. url은 Promise여도 된다. record를
   * 주면 실행 기록 표 대신 그 함수로 남긴다
   */
  async function run(btn, { out, title, url, count, sender, note, pool, record = history }) {
    page.mount(btn.closest('section').querySelector('.board-slot'));
    try {
      const request = { title, url: await url, count, sender, note, pool };
      const { failed, summary, body } = await (sender ? remote : burst)(page, request);
      record($(out), title, summary, failed[0], body);
    } catch (e) {
      record($(out), title, null, e.message);
    }
  }

  return { run };
})();
