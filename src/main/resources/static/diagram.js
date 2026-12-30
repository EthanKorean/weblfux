// 시퀀스 다이어그램·플로우차트를 SVG로 그린다 (외부 라이브러리 없음).
// 사용: <figure class="dia" data-dia="이름"></figure>. 내용은 아래 DEFS에 추가한다.
(() => {
  // 시퀀스: m = 메시지 [보내는 쪽, 받는 쪽, 글, 'back'이면 점선], box = [위치, 글, 상태 색]
  // 플로우: nodes = [id, 열, 행, 종류(q 판단 / end 결과),
  // [줄, 줄], 상태 색], edges = [시작, 끝, 글]
  const DEFS = {
    blocking: {
      title: '멈출 때 (블로킹): #2는 #1이 끝날 때까지 기다린다',
      actors: ['클라이언트', '이벤트 루프'],
      steps: [
        { m: [0, 1, '#1 요청'] },
        { m: [0, 1, '#2 요청 (#1이 끝나야 읽음)'] },
        { box: [1, '#1로 1초 멈춤', 'block'] },
        { m: [1, 0, '#1 응답 · 1초', 'back'] },
        { box: [1, '#2로 1초 멈춤', 'block'] },
        { m: [1, 0, '#2 응답 · 2초', 'back'] },
      ],
    },
    nonblocking: {
      title: '멈추지 않을 때 (논블로킹): 기다리는 동안 #2도 받는다',
      actors: ['클라이언트', '이벤트 루프', '타이머'],
      steps: [
        { m: [0, 1, '#1 요청'] },
        { m: [1, 2, '#1 타이머 등록'] },
        { m: [0, 1, '#2 요청'] },
        { m: [1, 2, '#2 타이머 등록'] },
        { box: [2, '함께 1초 기다림', 'wait'] },
        { m: [2, 1, '1초 지남', 'back'] },
        { m: [1, 0, '#1, #2 응답 · 1초', 'back'] },
      ],
    },
    offload: {
      title: '이벤트 루프 대신 다른 스레드가 멈춘다',
      actors: ['클라이언트', '이벤트 루프', 'boundedElastic'],
      steps: [
        { m: [0, 1, '#1 요청'] },
        { m: [1, 2, '작업 넘김'] },
        { box: [1, '다음 요청 받음', 'done'] },
        { box: [2, '1초 멈춤', 'offl'] },
        { m: [2, 1, '결과', 'back'] },
        { m: [1, 0, '#1 응답 · 1초', 'back'] },
      ],
    },
    choose: {
      title: '호출할 코드를 어디서 실행할지 정하는 방법',
      nodes: [
        ['a', 0, 0, 'q', ['스레드를 멈추는 코드?']],
        ['b', 1, 0, 'end', ['이벤트 루프에서', '그대로 실행'], 'done'],
        ['c', 0, 1, 'q', ['멈추지 않는', '대체 도구가 있나?']],
        ['d', 1, 1, 'end', ['도구를 바꾼다', 'R2DBC, WebClient'], 'done'],
        ['e', 0, 2, 'end', ['boundedElastic', '스레드에서 실행'], 'offl'],
      ],
      edges: [
        ['a', 'b', '아니오'],
        ['a', 'c', '예'],
        ['c', 'd', '예'],
        ['c', 'e', '아니오'],
      ],
    },
    subscribe: {
      title: 'Mono가 실행되는 순서',
      actors: ['컨트롤러', 'WebFlux', 'Mono'],
      steps: [
        { box: [0, 'Mono 만들기만 함', 'plain'] },
        { m: [0, 1, 'Mono 반환'] },
        { m: [1, 2, 'subscribe'] },
        { m: [2, 1, 'onSubscribe', 'back'] },
        { m: [1, 2, 'request(n)'] },
        { box: [2, '이때 실행', 'done'] },
        { m: [2, 1, 'onNext(값)', 'back'] },
        { m: [2, 1, 'onComplete', 'back'] },
      ],
    },
    alpn: {
      title: 'HTTPS 연결을 맺으면서 HTTP 버전을 정한다',
      actors: ['브라우저', '서버 (8002)'],
      steps: [
        { m: [0, 1, 'TCP SYN'] },
        { m: [1, 0, 'SYN-ACK', 'back'] },
        { m: [0, 1, 'ClientHello · ALPN: h2, http/1.1'] },
        { m: [1, 0, 'ServerHello … · ALPN: h2', 'back'] },
        { box: [1, 'HTTP/2로 정함', 'done'] },
        { m: [0, 1, 'Finished · HTTP/2 요청'] },
        { m: [1, 0, '응답', 'back'] },
      ],
    },
    h2block: {
      title: 'HTTP/2: 이벤트 루프 하나가 모든 요청을 차례로 처리한다',
      actors: ['브라우저', '이벤트 루프 1', '이벤트 루프 2'],
      steps: [
        { m: [0, 1, '요청 3개 (연결 1개)'] },
        { box: [2, '할 일 없음', 'plain'] },
        { box: [1, '요청 1로 1초 멈춤', 'block'] },
        { box: [1, '요청 2로 1초 멈춤', 'block'] },
        { box: [1, '요청 3으로 1초 멈춤', 'block'] },
        { m: [1, 0, '응답 · 3초', 'back'] },
      ],
    },
    tcptls: {
      title: '기존 (TCP + TLS 1.3): 2번 왕복한 뒤 요청',
      actors: ['클라이언트', '서버'],
      steps: [
        { m: [0, 1, 'SYN'] },
        { m: [1, 0, 'SYN-ACK (왕복 1번)', 'back'] },
        { m: [0, 1, 'ACK · ClientHello'] },
        { m: [1, 0, 'ServerHello … Finished (왕복 2번)', 'back'] },
        { m: [0, 1, 'Finished · HTTP 요청'] },
      ],
    },
    quic: {
      title: 'HTTP/3 (QUIC): 1번 왕복한 뒤 요청',
      actors: ['클라이언트', '서버'],
      steps: [
        { m: [0, 1, 'Initial · ClientHello'] },
        { m: [1, 0, 'ServerHello … Finished (왕복 1번)', 'back'] },
        { m: [0, 1, 'Finished · HTTP 요청'] },
      ],
    },
    altsvc: {
      title: '브라우저가 HTTP/3를 쓰게 되는 과정',
      nodes: [
        ['a', 0, 0, 'q', ['Alt-Svc를 받은', '적이 있나?']],
        ['b', 1, 0, 'end', ['HTTP/2로 요청'], 'plain'],
        ['c', 2, 0, 'end', ['Alt-Svc 기억', '다음 요청부터 시도'], 'plain'],
        ['d', 0, 1, 'q', ['HTTP/3 연결에', '성공했나?']],
        ['e', 1, 1, 'end', ['HTTP/2를 계속 사용'], 'wait'],
        ['f', 0, 2, 'end', ['HTTP/3 사용'], 'done'],
      ],
      edges: [
        ['a', 'b', '아니오'],
        ['b', 'c', ''],
        ['a', 'd', '예'],
        ['d', 'e', '아니오'],
        ['d', 'f', '예'],
      ],
    },
  };

  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const text = (x, y, s, cls) => `<text x="${x}" y="${y}" class="${cls || ''}">${esc(s)}</text>`;
  // 화살표: 끝점에 삼각형을 직접 그린다 (marker id가 그림끼리 겹치는 문제를 피함)
  function arrow(x1, y1, x2, y2, back) {
    const h = y1 === y2,
      s = Math.sign(h ? x2 - x1 : y2 - y1);
    const head = h
      ? `${x2},${y2} ${x2 - 8 * s},${y2 - 4} ${x2 - 8 * s},${y2 + 4}`
      : `${x2},${y2} ${x2 - 4},${y2 - 8 * s} ${x2 + 4},${y2 - 8 * s}`;
    return `<line class="ln${back ? ' back' : ''}" x1="${x1}" y1="${y1}" x2="${x2}"
      y2="${y2}"/><polygon class="hd" points="${head}"/>`;
  }

  function sequence(d) {
    const W = 470,
      M = 72,
      ROW = 38,
      n = d.actors.length;
    const x = i => M + ((W - 2 * M) * i) / (n - 1);
    const H = 48 + d.steps.length * ROW + 10;
    let out = '';
    d.actors.forEach((a, i) => {
      out +=
        `<line class="life" x1="${x(i)}" y1="32" x2="${x(i)}" y2="${H - 4}"/>` +
        `<rect class="actor" x="${x(i) - 60}" y="4" width="120" height="28" rx="6"/>` +
        text(x(i), 23, a, 'b');
    });
    d.steps.forEach((s, k) => {
      const y = 48 + k * ROW + 20;
      if (s.m) {
        const [a, b, label, back] = s.m;
        out += text((x(a) + x(b)) / 2, y - 7, label, 'lb') + arrow(x(a), y, x(b), y, back);
      } else {
        const [i, label, kind] = s.box;
        out +=
          `<rect class="k-${kind}" x="${x(i) - 62}" y="${y - 17}" ` +
          'width="124" height="26" rx="5"/>' +
          text(x(i), y, label, 'on-' + kind);
      }
    });
    return [W, H, out];
  }

  function flow(d) {
    const BW = 176,
      BH = 60,
      GX = 64,
      GY = 38;
    const cols = Math.max(...d.nodes.map(v => v[1])) + 1,
      rows = Math.max(...d.nodes.map(v => v[2])) + 1;
    const at = {};
    d.nodes.forEach(v => (at[v[0]] = { x: 4 + v[1] * (BW + GX), y: 4 + v[2] * (BH + GY) }));
    let out = '';
    d.edges.forEach(([a, b, label]) => {
      const p = at[a],
        q = at[b];
      if (p.y === q.y)
        out +=
          arrow(p.x + BW, p.y + BH / 2, q.x, q.y + BH / 2) +
          text((p.x + BW + q.x) / 2, p.y + BH / 2 - 7, label, 'lb');
      else
        out +=
          arrow(
            p.x + BW / 2,
            p.y + BH,
            q.x + BW / 2,
            q.y + (d.nodes.find(v => v[0] === b)[3] === 'end' ? 6 : 0),
          ) + text(p.x + BW / 2 + 26, (p.y + BH + q.y) / 2 + 4, label, 'lb');
    });
    d.nodes.forEach(([id, , , type, lines, kind]) => {
      const { x, y } = at[id],
        cx = x + BW / 2,
        cy = y + BH / 2;
      out +=
        type === 'q'
          ? `<polygon class="actor"
            points="${cx},${y} ${x + BW},${cy} ${cx},${y + BH} ${x},${cy}"/>`
          : `<rect class="k-${kind}" x="${x}" y="${y + 6}" width="${BW}" height="${BH - 12}"
            rx="6"/>`;
      lines.forEach(
        (l, k) =>
          (out += text(
            cx,
            cy + 4 + (k - (lines.length - 1) / 2) * 16,
            l,
            type === 'q' ? 'b' : 'on-' + kind,
          )),
      );
    });
    return [cols * BW + (cols - 1) * GX + 8, rows * BH + (rows - 1) * GY + 8, out];
  }

  function describe(d) {
    return (
      d.title +
      '. ' +
      (d.steps
        ? d.steps.map(s =>
            s.m
              ? `${d.actors[s.m[0]]}에서 ${d.actors[s.m[1]]}: ${s.m[2]}`
              : `${d.actors[s.box[0]]}: ${s.box[1]}`,
          )
        : d.edges.map(([a, b, l]) => {
            const f = id => d.nodes.find(v => v[0] === id)[4].join(' ');
            return `${f(a)} ${l} → ${f(b)}`;
          })
      ).join(', ')
    );
  }

  function render(el) {
    const d = DEFS[el.dataset.dia];
    if (!d) return;
    const [w, h, body] = d.steps ? sequence(d) : flow(d);
    el.innerHTML = `<figcaption>${esc(d.title)}</figcaption><div class="scroll"><svg
      viewBox="0 0 ${w} ${h}"
      style="max-width:${Math.round(w * 1.1)}px;min-width:${Math.min(w, 380)}px" role="img"
      aria-label="${esc(describe(d)).replace(/"/g, '&quot;')}">${body}</svg></div>`;
  }

  document.addEventListener('DOMContentLoaded', () =>
    document.querySelectorAll('.dia[data-dia]').forEach(render),
  );
})();
