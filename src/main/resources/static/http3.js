// HTTP/3 1~4단계 페이지의 실험 버튼. 본문 끝에서 불러온다
if ($('chrome-cmd'))
  $('chrome-cmd').textContent =
    [
      'google-chrome --user-data-dir=/tmp/h3-test',
      `--origin-to-force-quic-on=${location.host}`,
      '--ignore-certificate-errors-spki-list=<위에서 나온 값>',
      `${location.origin}/http3-2.html`,
    ].join(' \\\n  ');

// ── 실험 1: 패킷 분실 시뮬레이션 ──────────────────────────
const sim = (() => {
  const STREAMS = ['이미지', '스크립트', 'API'];
  const PER = 4,
    GAP = 100,
    FIRST = 300,
    RETRY = 1500;
  const LOST = { s: 1, k: 1 }; // 스크립트(1)의 2번째 패킷(1)
  // 보낸 순서: 이미지1 스크립트1 API1 이미지2 스크립트2 ...
  const packets = [];
  for (let k = 0; k < PER; k++)
    for (let s = 0; s < STREAMS.length; s++) packets.push({ s, k, seq: packets.length });
  let lossOn = true,
    start = 0,
    timer = null;

  const arrive = p =>
    FIRST + p.seq * GAP + (lossOn && p.s === LOST.s && p.k === LOST.k ? RETRY : 0);
  const isLostNow = (p, t) =>
    lossOn && p.s === LOST.s && p.k === LOST.k && t >= FIRST + p.seq * GAP && t < arrive(p);

  // 앱에 넘겨주는 시각: TCP는 앞의 모든 패킷, QUIC는 같은 스트림의 앞 패킷가 다 와야 함
  function deliver(p, mode) {
    const before = packets.filter(q => q.seq <= p.seq && (mode === 'tcp' || q.s === p.s));
    return Math.max(...before.map(arrive));
  }

  function draw(t) {
    ['tcp', 'quic'].forEach(mode => {
      const html = STREAMS.map((name, s) => {
        const mine = packets.filter(p => p.s === s);
        const cells = mine
          .map(p => {
            const cls = isLostNow(p, t)
              ? 'lost'
              : t >= deliver(p, mode)
                ? 'ok'
                : t >= arrive(p)
                  ? 'wait'
                  : '';
            return `<div class="pk ${cls}">${p.k + 1}</div>`;
          })
          .join('');
        const fin = Math.max(...mine.map(p => deliver(p, mode)));
        const done = t >= fin;
        const end = done ? '완료 ' + (fin / 1000).toFixed(2) + '초' : '';
        return `<div class="row"><span class="lbl">${name}</span>${cells}<span
          class="fin ${done ? 'done' : ''}">${end}</span></div>`;
      }).join('');
      $('belt-' + mode).innerHTML = html;
    });
    $('simclock').textContent = (t / 1000).toFixed(2) + '초';
  }

  function play(withLoss) {
    lossOn = withLoss;
    clearInterval(timer);
    start = performance.now();
    const end = Math.max(...packets.map(p => deliver(p, 'tcp'))) + 400;
    timer = setInterval(() => {
      const t = performance.now() - start;
      draw(Math.min(t, end));
      if (t >= end) clearInterval(timer);
    }, 50);
  }
  return { play, draw };
})();
if ($('belt-tcp')) sim.draw(0);

// ── 실험 2: Alt-Svc 헤더 ─────────────────────────────────
function altSvc(btn) {
  return Lab.locked(btn, async () => {
    try {
      const res = await fetch('/api/proto/whoami', { cache: 'no-store' });
      const r = await res.json();
      const alt = res.headers.get('alt-svc');
      $('out-alt').textContent = '';
      Lab.record(
        $('out-alt'),
        ['서버가 받은 버전', 'alt-svc'],
        [r.protocol, alt || '없음 · HTTP/3 서버 상태를 로그에서 확인'],
      );
    } catch (e) {
      $('out-alt').textContent = '요청 실패: ' + e.message;
    }
  });
}

// ── 실험 4: 서버 안 HTTP/3 클라이언트 ──────────────────────
const selfTest = (btn, path) =>
  Factory.run(btn, {
    out: 'out-4',
    title: `HTTP/3 · ${path} × 6`,
    count: 6,
    sender: 'HTTP/3 클라이언트',
    url: `/api/proto/h3-self-test?count=6&path=${path}`,
    note: r => `클라이언트가 받은 응답의 HTTP 버전: ${r.clientProtocol}`,
  });

// ── 실험 3: 브라우저가 쓴 프로토콜 ─────────────────────────
function browserH3(btn) {
  const out = $('out-3');
  out.textContent = '';
  return Lab.locked(btn, async () => {
    try {
      for (let k = 1; k <= 5; k++) {
        const url =
          Lab.urlFor(location.protocol, location.port, '/api/proto/whoami') +
          '?try=' +
          k +
          '-' +
          Date.now();
        const res = await fetch(url, { cache: 'no-store' });
        const r = await res.json();
        Lab.record(
          out,
          ['요청', '브라우저가 쓴 버전', '서버가 받은 버전'],
          [k + '회', Lab.usedProtocol(url), r.protocol],
        );
        await new Promise(ok => setTimeout(ok, 300));
      }
    } catch (e) {
      Lab.record(out, ['요청', '브라우저가 쓴 버전', '서버가 받은 버전'], ['실패', e.message, '-']);
    }
  });
}

// ── 실험 5: 첫 응답까지 걸리는 시간 (계산) ───────────────────
const HANDSHAKES = [
  ['TCP + TLS 1.3', 2],
  ['QUIC, 처음 접속', 1],
  ['QUIC 0-RTT, 다시 접속', 0],
]; // 요청 전에 왕복하는 횟수

function firstResponse(rtt) {
  const out = $('out-5');
  out.textContent = '';
  HANDSHAKES.forEach(([name, trips]) => {
    const total = (trips + 1) * rtt;
    const row = Lab.record(
      out,
      ['연결 방법', '연결을 맺는 시간', '요청과 응답', '첫 응답까지', '시간 막대'],
      [name, trips * rtt + 'ms', rtt + 'ms', total + 'ms', ''],
    );
    const bar = document.createElement('div');
    bar.className = 'rtt';
    for (let k = 0; k <= trips; k++) {
      const part = bar.appendChild(document.createElement('i'));
      part.className = k < trips ? 'connect' : 'request';
      part.textContent = k < trips ? '연결' : '요청';
    }
    row.lastElementChild.appendChild(bar);
  });
}
