// 네트워크 바: 개발자도구의 네트워크 탭처럼, 브라우저가 잰 요청별 시간을 화면 아래에 보여 준다.
//
// - 시간·상태·프로토콜: 브라우저의 Resource Timing 값 그대로 (PerformanceObserver)
// - 연결: 브라우저가 알려 주지 않는다. 현황판 방송의 clientPort(서버가 본 클라이언트 포트)를 run·n으로 맞춘다
// - 헤더와 바디: fetch를 감싸 응답을 복사해 둔다. 요청 헤더는 서버가 받은 값을 응답 헤더로 돌려준다 (RequestHeadersFilter)
// - 대상: /api/ 요청. 화면이 스스로 보내는 요청(서버 정보, 준비 점검)은 주소에 ?check를 붙여 뺀다
// factory.js가 방송을 'monitor' 이벤트로 넘겨준다. 모양은 common.css의 .netbar
(() => {
  const MAX_ROWS = 400;              // HTTP/2 실험 5의 세 실행(100+101+150개)을 함께 볼 수 있는 수
  const GAP = 1000;                 // 꼬리표(run, batch)가 없는 같은 요청은 1초 안에 이어지면 한 실험으로 묶는다
  const groups = [];                // {key, name, rows}, 오래된 것부터
  const ports = new Map();          // 'run/n' → 서버가 본 클라이언트 포트
  let fresh = 0;                    // 접혀 있는 동안 새로 끝난 요청 수
  let ui = null;
  let drawing = false;

  // 저장이 막힌 환경(사생활 보호 모드 등)에서도 동작하게 한다
  const store = {
    get(k) { try { return localStorage.getItem('netbar.' + k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem('netbar.' + k, v); } catch (e) { /* 기억만 못 할 뿐 */ } },
  };

  // ── 0. 헤더와 바디 ───────────────────────────────────────
  const ECHO = 'x-study-request-headers';   // 서버가 받은 요청 헤더를 담은 응답 헤더
  const MAX_BODY = 900;                      // 툴팁에 보여 줄 바디 글자 수
  const sent = [];                           // 보냈지만 아직 표의 줄과 짝을 맞추지 않은 요청 {url, at, ...}

  const realFetch = window.fetch;
  window.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    const answer = realFetch(input, init);
    if (!url.pathname.startsWith('/api/') || url.searchParams.has('check')) return answer;
    const io = { url: url.href, at: performance.now(), method: (init && init.method) || input.method || 'GET', reqBody: init && init.body };
    sent.push(io);
    if (sent.length > MAX_ROWS) sent.shift();
    answer.then(async res => {
      io.status = `${res.status} ${res.statusText}`.trim();
      io.resHeaders = [...res.headers].filter(([name]) => name !== ECHO);
      try { io.reqHeaders = Object.entries(JSON.parse(decodeURIComponent(res.headers.get(ECHO)))); } catch (e) { /* 없으면 툴팁에 알린다 */ }
      const body = await res.clone().text();
      io.size = body.length;
      io.resBody = pretty(body);
    }).catch(() => { /* 실패는 부른 쪽이 처리한다 */ });
    return answer;
  };

  function pretty(body) {
    let text = body;
    try { text = JSON.stringify(JSON.parse(body), null, 2); } catch (e) { /* JSON이 아니면 그대로 */ }
    return text.length > MAX_BODY ? text.slice(0, MAX_BODY) + `\n… (${(text.length - MAX_BODY).toLocaleString()}자 더 있음)` : text;
  }

  /** 표의 줄이 된 요청의 헤더와 바디. 주소가 같은 요청이 여럿이면 보낸 시각이 가장 가까운 것 */
  function takeSent(e) {
    const same = sent.filter(io => io.url === e.name);
    if (!same.length) return null;
    const io = same.reduce((a, b) => Math.abs(b.at - e.startTime) < Math.abs(a.at - e.startTime) ? b : a);
    sent.splice(sent.indexOf(io), 1);
    return io;
  }

  /** 줄 하나의 헤더와 바디 */
  function headersOf(r) {
    const io = r.io;
    const title = (r.n ? `#${r.n} ` : '') + (io ? io.method + ' ' : '') + r.path + (io && io.status ? ' → ' + io.status : '');
    if (!io) return { title, notes: ['헤더와 바디를 볼 수 없는 요청이다.', 'SSE를 받는 EventSource는 헤더를 화면 코드에 알려 주지 않는다.'] };
    if (!io.resHeaders) return { title, notes: ['응답을 받지 못해 헤더와 바디가 없다.'] };
    return { title, parts: [
      { title: '요청 헤더 (서버가 받은 값)', pairs: io.reqHeaders, note: io.reqHeaders ? '' : '서버가 알려 주지 않았다.' },
      { title: '응답 헤더', pairs: io.resHeaders },
      { title: '요청 바디', text: io.reqBody ? pretty(String(io.reqBody)) : null, note: io.reqBody ? '' : `없음 (${io.method} 요청)` },
      { title: '응답 바디', text: io.resBody || null, note: io.resBody ? '' : io.size === 0 ? '없음' : '받는 중' },
    ] };
  }

  const sec = ms => Tip.time(ms / 1000);
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };

  // ── 1. 모으기 ───────────────────────────────────────────
  function add(e) {
    const url = new URL(e.name);
    if (!url.pathname.startsWith('/api/') || url.searchParams.has('check')) return;
    const run = url.searchParams.get('run');
    const n = url.searchParams.get('n');
    const id = run || url.searchParams.get('batch');      // batch: 현황판 없이 여러 개를 보내는 실험의 실행 번호
    const last = groups[groups.length - 1];
    let g = id
      ? groups.find(x => x.key === id)
      : last && last.key === url.host + url.pathname && e.startTime - last.end < GAP ? last : null;
    if (!g) {
      g = { key: id || url.host + url.pathname, path: url.pathname, rows: [], end: 0 };
      groups.push(g);
    }
    g.rows.push({ e, run, n, path: url.pathname, port: url.port, io: takeSent(e) });
    g.rows.sort((a, b) => a.n && b.n ? a.n - b.n : a.e.startTime - b.e.startTime);
    g.end = Math.max(g.end, e.responseEnd);
    while (groups.length > 1 && groups.reduce((s, x) => s + x.rows.length, 0) > MAX_ROWS) groups.shift();
    if (!isOpen()) fresh++;
    draw();
  }

  /** 세 구간. 브라우저가 값을 주지 않으면 null (다른 포트인데 Timing-Allow-Origin이 없거나, 연결 실패) */
  function phases(e) {
    if (!e.requestStart || !e.responseStart) return null;
    return { queue: e.requestStart - e.startTime, wait: e.responseStart - e.requestStart, recv: e.responseEnd - e.responseStart };
  }

  // ── 2. 그리기 ───────────────────────────────────────────
  const COLS = [
    ['요청', '#번호와 경로. 줄에 마우스를 올리면 헤더와 바디가 나온다'],
    ['상태', 'HTTP 상태 코드'],
    ['프로토콜', '브라우저가 이 요청에 쓴 HTTP 버전'],
    ['연결', '서버가 알려 준 클라이언트 포트 번호. 번호가 같으면 같은 연결이다. 알 수 없으면 -'],
    ['보내기 전 대기', '브라우저가 요청을 만들고 실제로 보내기까지. 빈 연결을 기다리거나 새로 연결하는 시간'],
    ['서버 응답 대기', '요청을 보낸 뒤 응답의 첫 바이트가 올 때까지'],
    ['받기', '응답의 첫 바이트부터 마지막 바이트까지'],
    ['전체', '세 구간의 합'],
    ['시간 막대', '같은 실험의 첫 요청을 0초로 놓고 그린 막대'],
  ];

  const startOf = g => Math.min(...g.rows.map(r => r.e.startTime));

  function rowOf(r, t0, span) {
    const p = phases(r.e);
    const tr = el('tr');
    // 상태가 0이어도 응답을 받기 시작했으면 실패가 아니다. SSE는 다 받은 뒤 화면이 연결을 닫아 0이 된다
    const status = r.e.responseStatus;
    const failed = status === 0 && !r.e.responseStart;
    const cells = [
      (r.n ? `#${r.n} ` : '') + r.path,
      status || (failed ? '응답 없음' : '-'),
      r.e.nextHopProtocol ? Lab.protoName(r.e.nextHopProtocol) : '-',
      (r.n && ports.get(r.run + '/' + r.n)) || '-',
      ...(p ? [sec(p.queue), sec(p.wait), sec(p.recv)] : ['측정 불가', '측정 불가', '측정 불가']),
      sec(r.e.responseEnd - r.e.startTime),
    ];
    cells.forEach((c, k) => tr.appendChild(el('td', k > 3 ? 'num' : '', c)));
    if (failed || status >= 400) tr.className = 'bad';
    // 줄(시간 막대 제외)에는 헤더와 바디, 시간 막대에는 구간별 시간을 띄운다. 키보드로는 첫 칸에서 연다
    tr.cells[0].tabIndex = 0;
    tr.classList.add('req');
    tips.set(tr, () => headersOf(r));
    const track = el('div', 'track');
    track.tabIndex = 0;
    track.setAttribute('role', 'img');
    track.setAttribute('aria-label', cells[0] + ' 시간 막대. 전체 ' + cells[cells.length - 1]);
    tips.set(track, part => tipOf(r, t0, part));
    let left = r.e.startTime - t0;
    (p ? [['queue', p.queue], ['wait', p.wait], ['recv', p.recv]] : [['none', r.e.responseEnd - r.e.startTime]]).forEach(([cls, ms]) => {
      const bar = track.appendChild(el('i', cls));
      bar.style.left = left / span * 100 + '%';
      bar.style.width = ms / span * 100 + '%';
      left += ms;
    });
    tr.appendChild(el('td')).appendChild(track);
    return tr;
  }

  // 막대나 줄 → 툴팁 내용을 만드는 함수
  const tips = new WeakMap();

  /** 막대 하나의 상세 시간. part는 마우스가 가리키는 구간(queue, wait, recv) */
  function tipOf(r, t0, part) {
    const e = r.e;
    const p = phases(e);
    const title = (r.n ? `#${r.n} ` : '') + r.path;
    const rows = [['보낸 시각', '실험 시작 후 ' + sec(e.startTime - t0)]];
    const total = e.responseEnd - e.startTime;
    if (!p) {
      return { title, rows: [...rows, ['전체', sec(total)]],
        notes: ['브라우저가 구간별 시간을 알려 주지 않았다.', '연결에 실패했거나, 다른 포트의 서버가 시간 공개를 허용하지 않은 경우다 (Timing-Allow-Origin 헤더 없음).'] };
    }
    // 보내기 전 대기를 더 나눈다: 새 연결을 맺은 시간과 나머지
    const connect = e.connectEnd - e.connectStart;
    const tls = e.secureConnectionStart > 0 && connect > 0 ? e.connectEnd - e.secureConnectionStart : 0;
    const idle = Math.max(0, p.queue - connect);
    rows.push(['보내기 전 대기', sec(p.queue), 'faint', part === 'queue']);
    rows.push(['└ 연결', connect > 0 ? `새로 맺음 ${sec(connect)}` + (tls ? ` (그중 TLS ${sec(tls)})` : '') : '기존 연결을 이어서 씀']);
    rows.push(['서버 응답 대기', sec(p.wait), 'wait', part === 'wait']);
    rows.push(['받기', sec(p.recv), 'recv', part === 'recv']);
    rows.push(['전체', sec(total)]);
    if (e.encodedBodySize) rows.push(['응답 크기', e.encodedBodySize.toLocaleString() + '바이트']);

    const longest = part || Object.keys(p).sort((a, b) => p[b] - p[a])[0];
    const notes = [];
    if (longest === 'queue') {
      notes.push(idle > 100 && e.nextHopProtocol === 'http/1.1'
        ? 'HTTP/1.1은 서버당 연결이 최대 6개라, 빈 연결이 생길 때까지 브라우저 안에서 기다렸다.'
        : idle > 100 && connect === 0
        ? '연결 하나로 동시에 보낼 수 있는 요청 수(크롬은 100개)를 넘어, 앞 요청이 끝날 때까지 브라우저 안에서 기다렸다.'
        : '브라우저가 요청을 만들고 연결을 준비한 시간이다. 서버는 아직 이 요청을 모른다.');
    } else if (longest === 'wait') {
      notes.push('요청을 보낸 뒤 서버의 첫 응답을 기다린 시간이다.');
      if (r.n) notes.push(`서버에서 무슨 일이 있었는지는 요청 현황판 타임라인의 #${r.n} 막대에서 확인한다.`);
    } else {
      notes.push('응답의 첫 바이트부터 마지막 바이트까지 받은 시간이다.');
    }
    return { title, rows, notes };
  }

  function bindTips(body) {
    const trackOf = e => e.target.closest && e.target.closest('.track, tr.req');   // 막대가 먼저, 아니면 줄
    const point = e => {
      const track = trackOf(e);
      if (track) Tip.show(e.clientX, e.clientY, tips.get(track)(e.target.tagName === 'I' ? e.target.className : null), track);
    };
    body.addEventListener('pointermove', point);
    body.addEventListener('pointerdown', point);
    body.addEventListener('pointerout', e => {
      const track = trackOf(e);
      if (track && e.pointerType !== 'touch' && !track.contains(e.relatedTarget) && Tip.owns(track)) Tip.hide();
    });
    body.addEventListener('focusin', e => {
      const track = trackOf(e);
      if (!track || !e.target.matches(':focus-visible')) return;
      // 화면 밖 막대로 옮기면 표가 스크롤되면서 툴팁이 닫히므로, 스크롤이 끝난 다음에 띄운다
      setTimeout(() => {
        if (document.activeElement !== e.target) return;
        const b = track.getBoundingClientRect();
        Tip.show(b.left + 20, b.bottom - 6, tips.get(track)(null), track);
      }, 80);
    });
    body.addEventListener('focusout', e => { const track = trackOf(e); if (track && Tip.owns(track)) Tip.hide(); });
  }

  const titleOf = g => `${g.path} × ${g.rows.length} · 전체 ${sec(g.end - startOf(g))}`;

  function render() {
    drawing = false;
    if (!ui) return;
    const last = groups[groups.length - 1];
    ui.last.textContent = last ? titleOf(last).replace(/^.*\//, '') : '실험을 실행하면 요청별 시간이 표시됩니다';
    ui.pre.hidden = !last;
    ui.fresh.textContent = fresh ? `새 요청 ${fresh}개` : '';
    ui.empty.hidden = !!last;
    ui.table.hidden = !last;
    if (!isOpen()) return;
    if ([...ui.body.querySelectorAll('.track, tr.req')].some(t => Tip.owns(t))) Tip.hide();   // 표를 다시 그리면 막대가 바뀐다
    ui.body.textContent = '';
    [...groups].reverse().forEach(g => {      // 방금 실행한 실험이 맨 위
      const t0 = startOf(g);
      const head = ui.body.appendChild(el('tr', 'grp')).appendChild(el('th', '', titleOf(g)));
      head.colSpan = COLS.length;
      head.scope = 'rowgroup';
      g.rows.forEach(r => ui.body.appendChild(rowOf(r, t0, Math.max(1, g.end - t0))));
    });
  }

  function draw() {
    if (drawing) return;
    drawing = true;
    requestAnimationFrame(render);
  }

  // ── 3. 바와 패널 ─────────────────────────────────────────
  const isOpen = () => !!ui && !ui.panel.hidden;

  function setOpen(open) {
    ui.panel.hidden = !open;
    ui.grip.hidden = !open;
    ui.toggle.setAttribute('aria-expanded', open);
    store.set('open', open ? '1' : '0');
    if (open) fresh = 0;
    render();
  }

  function setHeight(px) {
    const max = Math.round(innerHeight * .7);
    const h = Math.round(Math.min(max, Math.max(120, px)));
    ui.panel.style.height = h + 'px';
    ui.grip.setAttribute('aria-valuemin', 120);
    ui.grip.setAttribute('aria-valuemax', max);
    ui.grip.setAttribute('aria-valuenow', h);
    return h;
  }

  function build() {
    const root = el('aside', 'netbar');
    root.setAttribute('aria-label', '네트워크 바');
    root.innerHTML = `
      <div class="grip" role="separator" aria-orientation="horizontal" aria-label="네트워크 표 높이 조절 (위아래 화살표 키)" tabindex="0" hidden></div>
      <div class="bar">
        <button type="button" class="toggle" aria-expanded="false" aria-controls="net-panel">네트워크</button>
        <div class="info"><span><span class="pre" hidden>최근 실험: </span><span class="last"></span></span><span class="fresh" role="status"></span></div>
        <button type="button" class="clear">기록 지우기</button>
      </div>
      <div class="panel" id="net-panel" tabindex="0" role="region" aria-label="요청별 시간 표" hidden>
        <div class="key">
          <span><i class="queue"></i>보내기 전 대기</span><span><i class="wait"></i>서버 응답 대기</span><span><i class="recv"></i>받기</span>
          <span>연결 번호는 서버가 알려 준 값, 나머지는 브라우저가 잰 값</span><span>줄에 마우스를 올리면 헤더와 바디, 시간 막대에 올리면 구간별 시간</span>
        </div>
        <p class="empty">아직 요청이 없습니다. 실험 버튼을 누르면 여기에 요청이 한 줄씩 나타납니다.</p>
        <table><thead><tr></tr></thead><tbody></tbody></table>
      </div>`;
    document.body.appendChild(root);
    const $ = s => root.querySelector(s);
    ui = { grip: $('.grip'), toggle: $('.toggle'), last: $('.last'), pre: $('.pre'), fresh: $('.fresh'), panel: $('.panel'), empty: $('.empty'), table: $('table'), body: $('tbody') };
    COLS.forEach(([name, tip], k) => {
      const th = ui.table.tHead.rows[0].appendChild(el('th', k > 3 && k < 8 ? 'num' : '', name));
      th.scope = 'col';
      th.title = tip;
    });

    bindTips(ui.body);
    let height = setHeight(Number(store.get('height')) || 280);
    const save = () => store.set('height', height);
    ui.toggle.addEventListener('click', () => setOpen(!isOpen()));
    $('.clear').addEventListener('click', () => { groups.length = 0; ports.clear(); fresh = 0; render(); });
    root.addEventListener('keydown', e => {
      if (e.key === 'Escape' && isOpen()) { setOpen(false); ui.toggle.focus(); }
    });
    ui.grip.addEventListener('keydown', e => {
      const step = { ArrowUp: 30, ArrowDown: -30 }[e.key];
      if (!step) return;
      e.preventDefault();
      height = setHeight(height + step);
      save();
    });
    ui.grip.addEventListener('pointerdown', e => {
      e.preventDefault();
      ui.grip.setPointerCapture(e.pointerId);
      const y = e.clientY;
      const from = height;
      const move = m => { height = setHeight(from + y - m.clientY); };
      ui.grip.addEventListener('pointermove', move);
      ui.grip.addEventListener('lostpointercapture', () => { ui.grip.removeEventListener('pointermove', move); save(); }, { once: true });
    });
    addEventListener('resize', () => setHeight(height));   // 창이 작아지면 표도 줄인다 (저장한 높이는 유지)
    // 바 높이만큼 아래를 비워, 목차 이동이나 Tab 이동 때 대상이 바에 가려지지 않게 한다
    new ResizeObserver(() => document.documentElement.style.setProperty('--net-h', root.offsetHeight + 'px')).observe(root);
    setOpen(store.get('open') === '1');
  }

  document.addEventListener('monitor', e => {
    const ev = e.detail;
    if (ev.stage !== 'received' || !ev.clientPort) return;
    ports.set(ev.run + '/' + ev.n, String(ev.clientPort));
    if (ports.size > 1000) ports.delete(ports.keys().next().value);
    // 방송이 응답보다 늦게 와서 이미 표에 있는 요청이면 연결 번호를 채운다
    if (groups.some(g => g.key === ev.run && g.rows.some(r => r.n === String(ev.n)))) draw();
  });

  new PerformanceObserver(list => list.getEntries().forEach(add)).observe({ type: 'resource', buffered: true });
  document.addEventListener('DOMContentLoaded', build);
})();
