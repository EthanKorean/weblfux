// 공장 현황판: 요청 하나하나가 지금 어느 단계에 있는지 실시간으로 보여 준다.
//
//   ① 보내는 쪽 → ② 연결(통로) → ③ 웨이터(이벤트 루프 스레드) → ④ 작업장 → ⑤ 완료
//
// 서버(MonitorHub)가 단계마다 사건을 방송하고, 이 파일이 그 사건을 받아 불을 켠다.
// 방송은 실험용 스레드와 분리된 전용 포트로 오기 때문에, 실험이 스레드를 멈춰도 현황판은 계속 움직인다.
// nav.js(Lab)가 먼저 로드되어 있어야 한다.
const Factory = (() => {
  // ── 1. 방송 듣기: 페이지당 연결 하나 ─────────────────────────
  const boards = new Set();
  const status = { text: '현황판 연결 중…', cls: '', link: null };

  function setStatus(text, cls, link) {
    Object.assign(status, { text, cls, link });
    boards.forEach(b => b.renderStatus());
  }

  Lab.info.then(info => {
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
      try { ev = JSON.parse(e.data); } catch (err) { return; }
      boards.forEach(b => b.onEvent(ev));
    };
  }).catch(() => setStatus('서버 정보를 받지 못함', 'err'));

  // ── 2. 도우미 ───────────────────────────────────────────
  // 이벤트 루프(웨이터) 스레드인가? 이름: reactor-http-nio-N 또는 reactor-http-epoll-N 등
  const isLoop = name => /reactor-http/.test(name || '');
  const short = name => (name || '?').replace('reactor-http-', '');
  const letter = k => k < 26 ? String.fromCharCode(65 + k) : 'Z' + (k - 25);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  const TEMPLATE = `
    <div class="fhead">
      <b>🏭 공장 현황판</b>
      <span class="ftitle">버튼을 누르면 여기서 요청이 움직입니다</span>
      <span class="fstatus"></span>
      <span class="fclock">0.00초</span>
    </div>
    <div class="flow">
      <div class="st" data-st="sent">
        <h4>① <span class="sender">브라우저</span></h4>
        <small class="senthint">보냈지만 아직 서버의 웨이터가 읽지 않은 요청</small>
        <div class="tokens"></div>
      </div>
      <div class="arrow">▶</div>
      <div class="st" data-st="conn">
        <h4>② 연결 (통로) <span class="cproto"></span></h4>
        <small>요청이 지나가는 길. 연결마다 클라이언트 포트 번호가 다름</small>
        <div class="conns"></div>
      </div>
      <div class="arrow">▶</div>
      <div class="st" data-st="threads">
        <h4>③ 웨이터 = 이벤트 루프 스레드</h4>
        <small>이 앱은 단 2명. 🟢 일하는 중 · 🔴 멈춤(아무것도 못 함)</small>
        <div class="threads"></div>
      </div>
      <div class="arrow">▶</div>
      <div class="st" data-st="work">
        <h4>④ 작업장</h4>
        <div class="sub" data-sub="block"><b>😴 Thread.sleep</b> <span class="d">웨이터가 직접 1초 기다림 → 웨이터 멈춤</span><div class="tokens"></div></div>
        <div class="sub" data-sub="wait"><b>⏰ 타이머 대기</b> <span class="d">Mono.delay: 예약만 하고 웨이터는 풀려남</span><div class="tokens"></div></div>
        <div class="sub" data-sub="offl"><b>👷 전담 직원</b> <span class="d">boundedElastic: 다른 스레드가 대신 기다림</span><div class="tokens"></div></div>
      </div>
      <div class="arrow">▶</div>
      <div class="st" data-st="done">
        <h4>⑤ 완료</h4>
        <small>응답을 다 받은 요청</small>
        <div class="tokens"></div>
      </div>
    </div>
    <div class="legend">
      <span><span class="tok">#1</span> 대기</span>
      <span><span class="tok recv">#1</span> 웨이터가 받음</span>
      <span><span class="tok block">#1</span> 스레드를 붙잡고 멈춤</span>
      <span><span class="tok wait">#1</span> 타이머 기다리는 중</span>
      <span><span class="tok offl">#1</span> 전담 직원이 처리 중</span>
      <span><span class="tok done">#1</span> 완료</span>
    </div>
    <div class="fsum"></div>
    <ol class="flog"><li>아직 실행한 실험이 없습니다. 실험 버튼을 눌러 보세요.</li></ol>`;

  // ── 3. 현황판 하나 ───────────────────────────────────────
  class Board {
    constructor(el) {
      this.el = el;
      el.classList.add('factory');
      el.innerHTML = TEMPLATE;
      this.$ = sel => el.querySelector(sel);
      this.run = null;
      boards.add(this);
      this.renderStatus();
      this.reset();
    }

    renderStatus() {
      const s = this.$('.fstatus');
      s.className = 'fstatus ' + status.cls;
      s.innerHTML = esc(status.text) + (status.link
        ? ` · <a href="${status.link}" target="_blank">인증서 수락하러 가기</a>` : '');
    }

    /** 실험 버튼이 있는 칸으로 현황판을 옮긴다 (페이지에 현황판은 하나) */
    mount(slot) {
      if (slot && this.el.parentElement !== slot) slot.appendChild(this.el);
    }

    reset() {
      this.tokens = new Map();      // 요청번호 → {el, n}
      this.conns = new Map();       // 클라이언트 포트 → {name, chips}
      this.threads = new Map();     // 스레드 이름 → {el, state, holder, since, count}
      this.received = [];           // received 사건 모음 (요약용)
      this.protocol = null;
      this.$('.conns').innerHTML = '';
      this.$('.cproto').textContent = '';
      this.$('.threads').innerHTML = '';
      this.el.querySelectorAll('.tokens').forEach(t => t.innerHTML = '');
      this.$('.flog').innerHTML = '';
      this.$('.fsum').style.display = 'none';
      // 웨이터 자리 2개를 미리 그려 둔다 (이 앱의 이벤트 루프 스레드는 2개)
      this.ghosts = [this.addThreadCard('웨이터 ? (아직 등장 전)', true), this.addThreadCard('웨이터 ? (아직 등장 전)', true)];
    }

    /**
     * 새 실험 시작. 실행 ID를 돌려준다. 요청 주소에 ?run=ID&n=번호 를 붙여야 이 현황판에 나타난다.
     * clientSends=false 이면 보내는 쪽이 서버 안 클라이언트(HTTP/3 실험)라서, 'sent' 사건이 올 때 토큰을 만든다.
     */
    begin({ title, count, sender = '브라우저', clientSends = true }) {
      if (this.busy) throw new Error('다른 실험이 아직 진행 중입니다. 끝난 뒤에 눌러 주세요');
      this.busy = true;
      this.lockButtons(true);
      this.reset();
      this.run = Math.random().toString(36).slice(2, 8);
      this.count = count;
      this.doneCount = 0;
      this.start = performance.now();
      this.finished = false;
      this.$('.ftitle').textContent = title;
      this.$('.sender').textContent = sender;
      if (clientSends) {
        for (let n = 1; n <= count; n++) this.makeToken(n);
        this.log(`${sender}가 요청 ${count}개를 동시에 보냈습니다. 이제 서버의 웨이터가 읽어 갈 차례입니다.`, 'blue');
      }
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
        this.locked.forEach(b => b.disabled = true);
      } else {
        (this.locked || []).forEach(b => b.disabled = false);
        this.locked = [];
      }
    }

    tick(run) {
      if (this.finished || run !== this.run) return;   // 이전 실험의 시계는 멈춤
      this.$('.fclock').textContent = this.elapsed().toFixed(2) + '초';
      // 멈춘 웨이터는 몇 초째 멈춰 있는지 계속 갱신
      this.threads.forEach(t => {
        if (t.state === 'blocked') t.el.querySelector('.tstate').textContent =
          `🔴 #${t.holder} 때문에 멈춤 ${((performance.now() - t.since) / 1000).toFixed(1)}초째 — 다른 손님 못 받음`;
      });
      this.updateSentHint();
      requestAnimationFrame(() => this.tick(run));
    }

    elapsed() { return (performance.now() - this.start) / 1000; }

    log(text, color = '') {
      const li = document.createElement('li');
      li.className = color;
      li.innerHTML = `<span class="tm">${this.run ? this.elapsed().toFixed(2) + '초' : ''}</span>${text}`;
      const ol = this.$('.flog');
      ol.appendChild(li);
      ol.scrollTop = ol.scrollHeight;
    }

    makeToken(n) {
      const el = document.createElement('span');
      el.className = 'tok';
      el.textContent = '#' + n;
      this.$('[data-st="sent"] .tokens').appendChild(el);
      const t = { el, n };
      this.tokens.set(n, t);
      return t;
    }

    /** 토큰을 다른 칸으로 옮기고 색·꼬리말을 바꾼다 (옮길 때마다 번쩍임) */
    move(n, where, cls, note) {
      const t = this.tokens.get(n) || this.makeToken(n);
      t.el.className = 'tok ' + (cls || '');
      t.el.innerHTML = '#' + n + (note ? `<i>${esc(note)}</i>` : '');
      const box = where === 'done' ? this.$('[data-st="done"] .tokens')
        : where === 'sent' ? this.$('[data-st="sent"] .tokens')
        : this.$(`[data-sub="${where}"] .tokens`);
      box.appendChild(t.el);
      t.el.style.animation = 'none';
      void t.el.offsetWidth;            // 애니메이션 다시 재생
      t.el.style.animation = '';
      this.relight();
    }

    /** 토큰이 있는 작업장 칸에 불을 켠다 */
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
        hint.textContent = '보냈지만 아직 서버의 웨이터가 읽지 않은 요청';
        hint.style.color = '';
      } else if (blocked) {
        hint.textContent = `⚠ ${waiting}개가 서버 앞에서 기다리는 중: 웨이터가 멈춰서 읽어 갈 사람이 없음`;
        hint.style.color = '#fca5a5';
      } else {
        hint.textContent = `${waiting}개가 웨이터가 읽어 가기를 기다리는 중`;
        hint.style.color = '';
      }
    }

    addThreadCard(label, ghost) {
      const el = document.createElement('div');
      el.className = 'thr' + (ghost ? ' ghost' : '');
      el.innerHTML = `<span class="tcount"></span><span class="lamp"></span><span class="tname">${esc(label)}</span><div class="tstate">${ghost ? '아직 요청을 받지 않음' : '쉬는 중'}</div>`;
      this.$('.threads').appendChild(el);
      return el;
    }

    /** 웨이터(이벤트 루프 스레드) 카드. 처음 보는 이름이면 빈 자리(유령 카드)를 채운다 */
    thread(name) {
      let t = this.threads.get(name);
      if (!t) {
        const ghost = this.ghosts.shift();
        const el = ghost || this.addThreadCard(name, false);
        el.classList.remove('ghost');
        el.querySelector('.tname').textContent = `웨이터 ${short(name)}`;
        t = { el, state: 'idle', holder: null, since: 0, count: 0, name };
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
      t.timer = setTimeout(() => { if (t.state === 'busy') this.setThread(t, 'idle', after || '쉬는 중 · 다음 일을 기다림'); }, 450);
    }

    connection(port, protocol) {
      let c = this.conns.get(port);
      if (!c) {
        const name = '연결 ' + letter(this.conns.size);
        this.$('.cproto').textContent = '· ' + protocol;
        const el = document.createElement('div');
        el.className = 'conn';
        el.title = `${protocol} · 클라이언트 포트 ${port}`;
        el.innerHTML = `<span class="cname">${name}</span><span class="cport">:${port}</span><span class="chips"></span>`;
        this.$('.conns').appendChild(el);
        c = { name, chips: el.querySelector('.chips') };
        this.conns.set(port, c);
        this.log(`새 <b>${name}</b>이 열렸습니다 (${esc(protocol)}, 클라이언트 포트 ${port}). 지금까지 연결 ${this.conns.size}개.`, 'violet');
      }
      return c;
    }

    // ── 서버가 보낸 사건 처리 ──
    onEvent(ev) {
      if (!this.run || ev.run !== this.run) return;
      const n = ev.n;
      const who = short(ev.thread);
      switch (ev.stage) {
        case 'sent':     // 서버 안 클라이언트가 보냄 (HTTP/3 실험)
          this.makeToken(n);
          this.log(`#${n} 서버 안의 HTTP/3 클라이언트가 보냄`, 'blue');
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
          if (isLoop(ev.thread)) {
            const t = this.thread(ev.thread);
            t.count++;
            t.el.querySelector('.tcount').textContent = `받은 요청 ${t.count}개`;
            this.flash(t, `🟢 #${n} 받는 중`);
          }
          this.log(`#${n} ${c.name}로 도착 → 웨이터 <b>${esc(who)}</b>가 받음`, 'blue');
          break;
        }

        case 'blocking':
          if (isLoop(ev.thread)) {
            const t = this.thread(ev.thread);
            clearTimeout(t.timer);
            t.holder = n;
            t.since = performance.now();
            this.setThread(t, 'blocked', `🔴 #${n} 때문에 멈춤`);
            this.move(n, 'block', 'block', who);
            this.log(`#${n} Thread.sleep 시작 → 웨이터 <b>${esc(who)}</b>가 1초 동안 꼼짝 못 함. 이 웨이터 담당 연결의 다른 요청도 같이 멈춥니다`, 'red');
          } else {
            this.move(n, 'offl', 'offl', who);
            this.log(`#${n} 전담 직원 <b>${esc(who)}</b>가 대신 1초 기다림. 웨이터는 이미 다음 손님에게 갔습니다`, 'violet');
          }
          break;

        case 'blocking-done':
          if (isLoop(ev.thread)) {
            const t = this.thread(ev.thread);
            if (t.holder === n) {
              t.holder = null;
              this.flash(t, `🟢 #${n} 깨어나서 응답 준비`);
            }
            this.log(`#${n} 1초 잠에서 깸 → 웨이터 ${esc(who)}가 다시 움직임`, 'green');
          } else {
            this.log(`#${n} 전담 직원 ${esc(who)}가 일을 마침`, 'green');
          }
          break;

        case 'waiting':
          this.move(n, 'wait', 'wait', '1초 타이머');
          if (isLoop(ev.thread)) this.flash(this.thread(ev.thread), `🟢 #${n} 타이머 걸고 바로 풀려남`);
          this.log(`#${n} 1초 타이머만 걸어 두고 웨이터 <b>${esc(who)}</b>는 바로 다음 일로 (스레드를 붙잡지 않음)`, 'amber');
          break;

        case 'resumed':
          this.move(n, 'wait', 'recv', who + '가 깨움');
          this.log(`#${n} 1초 뒤 타이머 스레드 <b>${esc(who)}</b>가 깨워서 이어 처리`, 'green');
          break;

        case 'done':
          this.move(n, 'done', 'done', '✓');
          if (++this.doneCount === this.count) this.log(`요청 ${this.count}개가 모두 끝났습니다.`, 'green');
          break;
      }
    }

    /** 브라우저가 응답을 다 받았을 때 (서버 방송이 늦게 와도 완료로 표시). 이전 실험의 늦은 응답은 무시 */
    clientDone(n, ok, run) {
      if (run !== this.run) return;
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
    finish(extra, measured, run) {
      if (run !== this.run) return null;   // 이전 실험의 늦은 마무리는 무시
      this.finished = true;
      this.busy = false;
      this.lockButtons(false);
      const total = measured != null ? measured : this.elapsed();
      this.$('.fclock').textContent = total.toFixed(2) + '초';
      const perThread = {};
      this.received.forEach(ev => perThread[short(ev.thread)] = (perThread[short(ev.thread)] || 0) + 1);
      const summary = {
        total,
        connections: this.conns.size,
        protocol: this.protocol || '?',
        perThread,
      };
      // 끝까지 한 번도 등장하지 않은 웨이터 자리는 "놀았음"으로 표시 (한쪽만 바빴다는 것이 한눈에 보이게)
      this.ghosts.forEach(g => {
        g.querySelector('.tname').textContent = '다른 웨이터';
        g.querySelector('.tstate').textContent = '😴 이번 실험 내내 요청을 하나도 못 받음 (놀았음)';
      });
      const threadText = Object.entries(perThread).map(([k, v]) => `${k} ${v}개`).join(', ') || '없음';
      const box = this.$('.fsum');
      box.style.display = 'block';
      box.textContent = `📋 결과: 전체 ${total.toFixed(1)}초 · 프로토콜 ${summary.protocol} · 연결 ${summary.connections}개 · 웨이터별 받은 요청: ${threadText}`
        + (extra ? '\n' + extra : '');
      return summary;
    }
  }

  // ── 4. 요청 여러 개를 동시에 보내고 현황판에 그리기 ─────────────
  /**
   * url 로 count개 요청을 동시에 보낸다. 각 요청 주소에 run·n 꼬리표를 붙여 현황판에 나타나게 한다.
   * 돌려주는 값: { results: [{n, t, ...응답}], failed: [메시지], summary }
   */
  async function burst(board, { title, url, count }) {
    const run = board.begin({ title, count });
    const t0 = performance.now();
    const results = [];
    const failed = [];
    await Promise.all(Array.from({ length: count }, (_, k) => k + 1).map(async n => {
      const sep = url.includes('?') ? '&' : '?';
      try {
        const res = await fetch(`${url}${sep}run=${run}&n=${n}`, { cache: 'no-store' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = await res.json();
        results.push({ n, t: (performance.now() - t0) / 1000, ...body });
        board.clientDone(n, true, run);
      } catch (e) {
        failed.push(`#${n}: ${e.message}`);
        board.clientDone(n, false, run);
      }
    }));
    const total = (performance.now() - t0) / 1000;
    await new Promise(r => setTimeout(r, 200));   // 방송이 응답보다 살짝 늦게 올 수 있어 잠깐 기다림
    const summary = board.finish(failed.length
      ? `⚠ 실패 ${failed.length}개 (${failed[0]}). 다른 포트라면 위 '준비 점검'에서 인증서를 수락했는지 확인하세요.` : '', total, run);
    return { results: results.sort((a, b) => a.n - b.n), failed, summary };
  }

  return { create: el => new Board(el), burst };
})();
