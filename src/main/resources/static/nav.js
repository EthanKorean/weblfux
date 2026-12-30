// 모든 페이지 공용: 상단 메뉴, 포트 정보, HTTPS 준비 점검.
// 페이지는 <body data-page="webflux|http2|http3|practice">
// 와 <nav class="menu" id="menu"></nav> 를 둔다.
const $ = id => document.getElementById(id);
function clearOut(id) {
  $(id).textContent = '';
}

const Lab = (() => {
  // 주제마다 단계별 페이지로 나뉜다. 페이지는 <body data-page="주제" data-step="번호">
  // server: 이 주제를 여는 서버. main은 기본 서버(HTTP/1.1), h2는 HTTPS 서버(HTTP/2)
  // steps: [주소, 이름, 묶음 이름]. 묶음 이름을 적으면 메뉴에서 그 단계 위에 표시한다
  const TOPICS = {
    webflux: {
      name: 'WebFlux',
      menu: '① WebFlux (HTTP/1.1)',
      server: 'main',
      steps: [
        ['/', '왜 필요할까'],
        ['/webflux-2.html', '이벤트 루프'],
        ['/webflux-3.html', 'Mono와 Flux'],
        ['/webflux-4.html', '연산자'],
        ['/webflux-5.html', '계층별 코드 비교'],
        ['/webflux-6.html', '블로킹 코드 다루기'],
        ['/webflux-7.html', '언제 사용될까'],
        ['/webflux-8.html', '동시에 실행할 개수', '심화'],
        ['/webflux-9.html', '백프레셔'],
        ['/webflux-10.html', '시간 제한과 재시도'],
        ['/webflux-11.html', '요청 정보 전달과 테스트'],
      ],
    },
    http2: {
      name: 'HTTP/2',
      menu: '② HTTP/2',
      server: 'h2',
      steps: [
        ['/http2.html', '왜 필요할까'],
        ['/http2-2.html', '연결 맺기'],
        ['/http2-3.html', 'WebFlux에서 쓸 때'],
        ['/http2-4.html', '심화'],
      ],
    },
    http3: {
      name: 'HTTP/3',
      menu: '③ HTTP/3',
      server: 'h2',
      steps: [
        ['/http3.html', '왜 필요할까'],
        ['/http3-2.html', '연결 맺기'],
        ['/http3-3.html', 'WebFlux에서 쓸 때'],
        ['/http3-4.html', '심화'],
      ],
    },
    practice: {
      name: '실전',
      menu: '④ 실전',
      server: 'main',
      steps: [
        ['/practice.html', 'DB와 트랜잭션', '주문 API'],
        ['/practice-2.html', '연결 풀'],
        ['/practice-3.html', '외부 API 오류 처리'],
        ['/practice-4.html', '입력값 검증과 예외 처리'],
        ['/practice-5.html', '오류 로그 읽기', '장애 대응'],
        ['/practice-6.html', '멈춘 이벤트 루프 찾기'],
        ['/practice-7.html', '부하 테스트와 지표', '운영'],
        ['/practice-8.html', '요청 추적 로그'],
        ['/practice-9.html', '보안과 종료'],
      ],
    },
  };
  const topic = () => TOPICS[document.body.dataset.page] || { name: '', steps: [] };
  const step = () => Number(document.body.dataset.step) || 0;

  // 서버가 알려 주는 포트 정보 (기본 서버, HTTP/2, HTTP/1.1+TLS, HTTP/3, 현황판 방송)
  // ?check: 실험 요청이 아니라는 표시. 네트워크 바에 나오지 않는다
  const info = fetch('/api/proto/info?check', { cache: 'no-store' }).then(r => r.json());

  // 지금 접속한 주소(IP 또는 이름)는 그대로 두고 프로토콜·포트·경로만 바꾼 주소
  function urlFor(scheme, port, path) {
    const u = new URL(location.href);
    u.protocol = scheme;
    u.port = String(port);
    u.pathname = path;
    u.search = '';
    u.hash = '';
    return u.href;
  }

  // 브라우저가 실제로 쓴 프로토콜 이름을 사람이 읽는 이름으로
  function protoName(p) {
    return (
      { 'http/1.1': 'HTTP/1.1', 'h2': 'HTTP/2', 'h3': 'HTTP/3', 'http/1.0': 'HTTP/1.0' }[p] ||
      p ||
      '알 수 없음'
    );
  }

  // 기본 250개가 차면 그 뒤의 요청은 브라우저가 기록하지 않는다
  performance.setResourceTimingBufferSize(2000);

  // 브라우저가 이 주소의 요청에 실제로 쓴 프로토콜 (Resource Timing)
  function usedProtocol(url) {
    const e = performance.getEntriesByName(url).pop();
    return protoName(e && e.nextHopProtocol);
  }

  // 이 페이지(HTML 문서)를 가져올 때 쓴 프로토콜
  function pageProtocol() {
    const nav = performance.getEntriesByType('navigation')[0];
    // 브라우저가 저장해 둔 화면을 다시 쓰면 값이 비어 있다
    return nav && nav.nextHopProtocol
      ? protoName(nav.nextHopProtocol)
      : '저장된 화면이라 알 수 없음';
  }

  /** 지금 화면을 HTTPS 실험 서버에서 받았는가. 기본 서버는 포트 포워딩으로 다른 포트일 수 있다 */
  function onTlsServer(i) {
    return !!i && !!i.mainPort && [i.h2Port, i.h1Port].map(String).includes(location.port);
  }

  /**
   * HTTPS 실험 서버의 화면에서 기본 서버의 화면으로 가는 링크의 포트를 고친다.
   * 같은 포트로 열면 실험이 HTTP/2로 실행된다
   */
  function linkToMain(i) {
    if (!onTlsServer(i)) return;
    const pages = Object.values(TOPICS)
      .filter(t => t.server === 'main')
      .flatMap(t => t.steps.map(([href]) => href));
    document.querySelectorAll('a[href^="/"]').forEach(a => {
      if (pages.includes(a.pathname)) a.href = urlFor('http:', i.mainPort, a.pathname) + a.hash;
    });
  }

  async function renderMenu() {
    const el = document.getElementById('menu');
    if (!el) return;
    const i = await info.catch(() => null);
    linkToMain(i);
    const page = document.body.dataset.page;
    // 주제의 1단계 주소. HTTP/2 서버가 꺼져 있으면 null
    const firstPage = ({ server, steps: [[path]] }) => {
      if (server === 'h2') return i && i.h2Port ? urlFor('https:', i.h2Port, path) : null;
      return onTlsServer(i) ? urlFor('http:', i.mainPort, path) : path;
    };
    const why = (i && i.problem) || 'HTTP/2·3 서버가 꺼져 있습니다';
    el.innerHTML =
      '<span class="brand">WebFlux</span>' +
      Object.entries(TOPICS)
        .map(([key, t]) => {
          const href = firstPage(t);
          return (
            `<a class="${key === page ? 'on' : ''} ${href ? '' : 'off'}"` +
            ` href="${href || '#'}" title="${href ? '' : why}">${t.menu}</a>`
          );
        })
        .join('') +
      `<span class="proto">이 화면을 받은 HTTP 버전: <b>${pageProtocol()}</b></span>`;
  }

  // 주소에 요청을 보내 응답이 오는지 (인증서를 아직 수락하지 않았으면 실패함)
  async function reachable(url) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 4000);
    try {
      const res = await fetch(url, { cache: 'no-store', signal: ac.signal });
      return res.ok;
    } catch (e) {
      return false;
    } finally {
      clearTimeout(timer);
      ac.abort(); // 현황판 방송처럼 끝나지 않는 응답은 확인만 하고 끊음
    }
  }

  /**
   * 페이지의 <section id="prep"></section>를 채운다.
   * 제목을 목차에 넣어야 하므로 목차보다 먼저 부른다
   */
  function renderPrep(box) {
    box.innerHTML = `
      <h2>준비 점검</h2>
      <ul class="guide"><li>이 화면의 실험은 HTTPS 포트 3개로 요청을 보낸다.</li><li>모두 <b
        style="color:var(--done)">✔ 준비됨</b>으로 나와야 실험할 수 있다.</li></ul>
      <ul class="prep"></ul>
      <button class="sub">다시 확인</button>
      <details class="help guide"><summary>인증서 경고가 뜨는 이유</summary>
        <ul>
          <li>이 서버의 인증서는 공인 기관이 아니라 이 서버가 직접 만든 것이라
              브라우저가 경고한다.</li>
          <li>경고 화면에서 <b>고급 → 계속</b>을 누른다. 포트마다 한 번씩 해야 한다.</li>
          <li>서버를 켤 때 인증서가 없으면 <code>scripts/make-cert.sh</code>가 만든다.
          <ul>
            <li><code>certs/</code> 폴더에 저장되고 git에는 올라가지 않는다.</li>
            <li>서버 PC의 IP가 인증서 안에 들어간다.</li>
          </ul></li>
        </ul>
      </details>`;
    box.querySelector('button').addEventListener('click', () => prepCheck(box));
  }

  /**
   * HTTPS 준비 점검: 실험에 쓰는 HTTPS 포트마다 브라우저가 인증서를 받아들였는지 확인한다.
   * 자체 서명 인증서라 처음엔 브라우저가 막는다.
   * 실패한 곳은 링크를 열어 "고급 → 계속"을 누르면 된다.
   */
  async function prepCheck(box) {
    const listEl = box.querySelector('.prep');
    const i = await info;
    const targets = [
      [
        `이 페이지 (HTTP/2, ${i.h2Port})`,
        urlFor('https:', i.h2Port, '/api/proto/whoami') + '?check',
      ],
      [
        `비교용 HTTP/1.1 서버 (${i.h1Port})`,
        urlFor('https:', i.h1Port, '/api/proto/whoami') + '?check',
      ],
      [`현황판 방송 (${i.monitorTlsPort})`, urlFor('https:', i.monitorTlsPort, '/stream')],
    ];
    listEl.innerHTML = targets
      .map(([label]) => `<li><span class="s wait">확인 중</span> ${label}</li>`)
      .join('');
    const results = await Promise.all(targets.map(([, url]) => reachable(url)));
    const ready = results.every(Boolean);
    // 문제가 없으면 한 줄로 줄인다
    box.querySelectorAll('.guide').forEach(e => {
      e.hidden = ready;
    });
    if (ready) {
      listEl.innerHTML = `<li><span class="s ok">✔ 준비됨</span> 실험에 쓰는 HTTPS 포트
        ${targets.length}개에 모두 연결된다</li>`;
      return;
    }
    listEl.innerHTML = targets
      .map(([label, url], k) =>
        results[k]
          ? `<li><span class="s ok">✔ 준비됨</span> ${label}</li>`
          : `<li><span class="s bad">✖ 막힘</span> ${label} → <a href="${url}" target="_blank">이
            링크를 열어</a> 경고 화면에서 <b>고급 → 계속(안전하지 않음)</b>을 누른 뒤, 이 페이지를
            새로고침</li>`,
      )
      .join('');
  }

  /**
   * 같은 실험 칸의 버튼을 모두 잠그고 task를 실행한다. 두 실행의 결과가 섞이지 않게 하기 위해서다
   */
  async function locked(btn, task) {
    const buttons = [...btn.closest('section').querySelectorAll('button')].filter(b => !b.disabled);
    buttons.forEach(b => (b.disabled = true));
    try {
      await task();
    } finally {
      buttons.forEach(b => (b.disabled = false));
    }
  }

  /**
   * 실행 결과를 표에 한 줄 추가한다. 표가 없으면 머리글과 함께 만든다.
   * 값은 글자로만 넣는다(HTML 해석 안 함)
   */
  function record(box, headers, cells) {
    let table = box.querySelector('table');
    if (!table) {
      box.innerHTML = '<table class="runs"><thead><tr></tr></thead><tbody></tbody></table>';
      table = box.querySelector('table');
      headers.forEach(
        h => (table.tHead.rows[0].appendChild(document.createElement('th')).textContent = h),
      );
    }
    const row = table.tBodies[0].insertRow();
    cells.forEach(c => (row.insertCell().textContent = c));
    return row;
  }

  /** 요청을 보내 응답을 받는다. 성공이 아니면 어떤 요청이 몇 번으로 실패했는지 에러로 던진다 */
  async function request(url, init) {
    const res = await fetch(url, { cache: 'no-store', ...init });
    if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
    return res;
  }

  /** 요청한 뒤 rows(응답 본문)이 돌려준 줄들을 표에 남긴다 */
  function toTable(btn, url, outId, headers, rows, init) {
    return locked(btn, async () => {
      try {
        const body = await (await request(url, init)).json();
        rows(body).forEach(cells => record($(outId), headers, cells));
      } catch (e) {
        const blank = headers.slice(2).map(() => '-');
        record($(outId), headers, ['요청 실패', e.message, ...blank]);
      }
    });
  }

  /**
   * 큰 제목과 탭 제목. 단계 번호와 이름은 TOPICS에만 적는다. 페이지의 h1에는
   * <small>부제목</small>만 둔다
   */
  function renderTitle() {
    const { name, steps } = topic();
    document.querySelector('h1').prepend(`${step()}단계. ${steps[step() - 1][1]} `);
    document.title = `WebFlux · ${name === 'WebFlux' ? '' : name + ' '}${step()}단계`;
  }

  /** 페이지 끝의 이전·다음 단계 버튼 */
  function renderPager() {
    const now = step();
    if (!now) return;
    const nav = document.body.appendChild(document.createElement('nav'));
    nav.className = 'pager';
    nav.setAttribute('aria-label', '이전·다음 단계');
    const STEPS = topic().steps;
    const add = (k, cls, text) => {
      if (!STEPS[k - 1]) return;
      const a = nav.appendChild(document.createElement('a'));
      a.className = cls;
      a.href = STEPS[k - 1][0];
      a.appendChild(document.createElement('small')).textContent = text;
      a.append(`${k}단계. ${STEPS[k - 1][1]}`);
    };
    add(now - 1, 'prev', '← 이전 단계');
    add(now + 1, 'next', '다음 단계 →');
  }

  /**
   * 본문을 목차와 같은 깊이로 들여 쓴다: 설명·실험(.part) → h2 → h3 → 내용.
   * 제목 뒤의 내용을 같은 깊이나 더 높은 제목이 나올 때까지 .depth로 묶는다.
   * 안쪽(h3)부터 묶어야 겹친다
   */
  function indent() {
    const END = '.part, script'; // 이전·다음 버튼과 네트워크 바는 이 뒤에 붙는다
    [
      ['h3', 'h3, h2, section'],
      ['h2', 'h2, section'],
      ['.part', ''],
    ].forEach(([head, stop]) => {
      document.querySelectorAll(head).forEach(h => {
        const box = document.createElement('div');
        box.className = 'depth';
        while (
          h.nextElementSibling &&
          !h.nextElementSibling.matches(stop ? `${stop}, ${END}` : END)
        )
          box.appendChild(h.nextElementSibling);
        if (box.firstChild) h.after(box);
      });
    });
  }

  /**
   * 페이지 목차. 본문의 h2(와 핵심 개념 카드 이름)를 읽어 자동으로 만든다.
   * 넓은 화면은 왼쪽 고정, 좁은 화면은 메뉴 아래 접히는 "목차". 배치는 common.css의 .toc
   */
  function renderToc(menuReady) {
    const menu = document.getElementById('menu');
    const heads = [...document.querySelectorAll('body h2')];
    if (!menu || !heads.length) return;
    const label = h =>
      [...h.childNodes]
        .filter(c => c.nodeName !== 'SMALL')
        .map(c => c.textContent)
        .join('')
        .trim();
    const items = [];
    let made = 0;
    const add = (el, text, group, sub) => {
      if (!el.id) el.id = 'toc-' + ++made;
      items.push({ el, text, group, sub });
    };
    heads.forEach(h => {
      const section = h.closest('section');
      add(section || h, label(h), section ? '실험' : '설명', false);
      const next = h.nextElementSibling;
      if (!section && next && next.matches('.concepts')) {
        next
          .querySelectorAll('dt')
          .forEach(dt => add(dt.parentElement, dt.textContent, '설명', true));
      }
    });

    const toc = document.createElement('nav');
    toc.className = 'toc';
    toc.setAttribute('aria-label', '이 페이지의 목차');
    toc.innerHTML = '<details><summary>목차</summary></details>';
    const box = toc.firstChild;
    let group = null;
    let ul;
    let host = box; // 목차를 넣을 곳. 단계가 있으면 지금 단계 바로 아래
    if (step()) {
      box.firstChild.textContent = topic().name + ' 단계';
      const list = box.appendChild(document.createElement('ol'));
      list.className = 'steps';
      topic().steps.forEach(([href, name, part], k) => {
        if (part) {
          const head = list.appendChild(document.createElement('li'));
          head.className = 'group';
          head.textContent = part;
        }
        const li = list.appendChild(document.createElement('li'));
        const a = li.appendChild(document.createElement('a'));
        a.href = href;
        a.textContent = `${k + 1}단계. ${name}`;
        if (k + 1 === step()) {
          a.className = 'here';
          a.setAttribute('aria-current', 'page');
          host = li.appendChild(document.createElement('div'));
        }
      });
    }
    const split = new Set(items.map(it => it.group)).size > 1; // 설명만 있는 페이지는 나누지 않는다
    items.forEach(it => {
      if (it.group !== group) {
        group = it.group;
        if (split) host.appendChild(document.createElement('p')).textContent = group;
        // 본문에도 같은 이름의 큰 제목을 넣어 설명과 실험을 나눈다
        const part = document.createElement('div');
        part.className = 'part';
        part.setAttribute('role', 'heading');
        part.setAttribute('aria-level', '2');
        part.textContent = group;
        if (split) it.el.before(part);
        ul = host.appendChild(document.createElement('ul'));
      }
      const li = ul.appendChild(document.createElement('li'));
      if (it.sub) li.className = 'sub';
      it.a = li.appendChild(document.createElement('a'));
      it.a.href = '#' + it.el.id;
      it.a.textContent = it.text;
    });
    menu.after(toc);
    indent();

    const wide = matchMedia('(min-width: 1180px)');
    const fit = () => {
      box.open = wide.matches;
    };
    wide.addEventListener('change', fit);
    fit();

    // 메뉴가 두 줄이 되면 높이가 달라지므로, 제목이 가려지지 않게 실제 높이를 CSS에 알려 준다
    const setHeight = () =>
      document.documentElement.style.setProperty('--menu-h', menu.offsetHeight + 'px');
    new ResizeObserver(setHeight).observe(menu);
    setHeight();

    let current = null;
    // 사용자가 화면을 직접 움직였나. 브라우저가 스스로 옮긴 스크롤은 세지 않는다
    let touched = false;
    let picked = null; // 방금 누른 항목. 사용자가 직접 스크롤하기 전까지는 이 항목을 강조한다
    function mark() {
      const line = menu.offsetHeight + 24;
      const atEnd = innerHeight + scrollY >= document.documentElement.scrollHeight - 2;
      const passed = items.filter(it => it.el.getBoundingClientRect().top <= line);
      const now =
        picked ||
        (atEnd && scrollY > 0 ? items[items.length - 1] : passed[passed.length - 1] || items[0]);
      if (now === current) return;
      if (current) current.a.removeAttribute('aria-current');
      current = now;
      now.a.setAttribute('aria-current', 'location');
      if (wide.matches) {
        // 긴 목차에서는 강조된 항목이 보이도록 목차 안에서만 스크롤
        const a = now.a.getBoundingClientRect();
        const t = toc.getBoundingClientRect();
        if (a.top < t.top + 8) toc.scrollTop -= t.top + 8 - a.top;
        else if (a.bottom > t.bottom - 8) toc.scrollTop += a.bottom - t.bottom + 8;
      }
    }
    items.forEach(it =>
      it.a.addEventListener('click', () => {
        picked = it;
        if (!wide.matches) box.open = false;
        mark();
      }),
    );
    ['wheel', 'touchmove', 'keydown', 'mousedown'].forEach(type =>
      addEventListener(
        type,
        e => {
          touched = true;
          if (!toc.contains(e.target)) picked = null;
        },
        { passive: true },
      ),
    );
    addEventListener('scroll', () => requestAnimationFrame(mark), { passive: true });
    addEventListener('resize', mark);
    // 목차가 만든 id로 바로 들어온 경우 (브라우저가 스크롤할 때는 아직 id가 없었음)
    const first = items.find(it => '#' + it.el.id === location.hash);
    const jump = () => {
      if (first) first.el.scrollIntoView();
    };
    jump();
    // 메뉴는 서버 정보를 받은 뒤에 채워져 높이가 달라진다.
    // 그동안 사용자가 움직이지 않았으면 다시 맞춘다
    menuReady.then(() => {
      setHeight();
      if (!touched) jump();
    });
    mark();
  }

  document.addEventListener('DOMContentLoaded', () => {
    const prep = $('prep');
    renderTitle();
    if (prep) renderPrep(prep);
    renderToc(renderMenu());
    renderPager();
    if (prep) prepCheck(prep);
  });
  return { info, urlFor, protoName, usedProtocol, locked, record, request, toTable };
})();
