// 시간 막대용 툴팁. 현황판 타임라인(factory.js)과 네트워크 바(network.js)가 함께 쓴다.
// Tip.show(x, y, { title, rows: [[이름, 값, 색 변수 이름, 강조]], notes: [문장],
//          parts: [{ title, pairs: [[이름, 값]], text, empty: 둘 다 없을 때 쓸 글 }] }, 막대, 닫힐
//          때 부를 함수)
// parts가 있으면 넓은 툴팁에 두 칸씩 나눠 보여 준다 (요청·응답의 헤더와 바디)
// 닫는 규칙(스크롤, Esc, 바깥 누르기)은 이 파일에만 둔다
const Tip = (() => {
  let box = null;
  let owner = null;
  let onHide = null;
  let ownerTop = 0; // 띄울 때 막대의 위치. 스크롤로 막대가 움직였는지 비교한다

  const time = s => (s < 0.1 ? Math.round(s * 1000) + 'ms' : s.toFixed(2) + '초');

  function show(x, y, data, from, closed) {
    if (owner && owner !== from) hide();
    if (!box) {
      box = document.createElement('div');
      box.className = 'tip';
      box.setAttribute('role', 'tooltip');
      document.body.appendChild(box);
    }
    owner = from;
    onHide = closed || null;
    ownerTop = owner.getBoundingClientRect().top;
    box.textContent = '';
    const add = (parent, tag, cls, text) => {
      const e = parent.appendChild(document.createElement(tag));
      if (cls) e.className = cls;
      if (text != null) e.textContent = text;
      return e;
    };
    add(box, 'b', '', data.title);
    box.classList.toggle('wide', !!data.parts);
    if (data.parts) {
      const grid = add(box, 'div', 'parts');
      data.parts.forEach(({ title, pairs = [], text, empty }) => {
        const part = add(grid, 'div');
        add(part, 'h6', '', title);
        pairs.forEach(([name, value]) => {
          const line = add(part, 'p');
          add(line, 'span', '', name + ': ');
          line.append(value);
        });
        if (text) add(part, 'pre', '', text);
        else if (!pairs.length) add(part, 'p', 'none', empty);
      });
    }
    if (data.rows) {
      const dl = add(box, 'dl');
      data.rows.forEach(([name, value, color, on]) => {
        const row = add(dl, 'div', on ? 'on' : '');
        const dt = add(row, 'dt');
        const dot = add(dt, 'i');
        if (color) dot.style.background = `var(--${color})`;
        dt.append(name);
        add(row, 'dd', '', value);
      });
    }
    if (data.notes && data.notes.length) {
      const ul = add(box, 'ul');
      data.notes.forEach(n => add(ul, 'li', '', n));
    }
    box.hidden = false;
    move(x, y);
  }

  /** 내용은 그대로 두고 위치만 옮긴다 */
  function move(x, y) {
    // 오른쪽·아래로 넘치면 반대쪽에 띄운다
    const w = box.offsetWidth,
      h = box.offsetHeight,
      gap = 14;
    const left = x + gap + w > innerWidth - 8 ? x - gap - w : x + gap;
    const top = y + gap + h > innerHeight - 8 ? y - gap - h : y + gap;
    box.style.left = Math.max(8, Math.min(left, innerWidth - w - 8)) + 'px';
    box.style.top = Math.max(8, top) + 'px';
  }

  const isOpen = () => !!box && !box.hidden;
  function hide() {
    const closed = onHide;
    if (box) box.hidden = true;
    owner = onHide = null;
    if (closed) closed();
  }

  // 막대가 화면에서 움직였을 때만 닫는다. 바닥에 고정된 네트워크 바는 페이지를 스크롤해도 그대로다
  addEventListener(
    'scroll',
    () => {
      if (isOpen() && Math.abs(owner.getBoundingClientRect().top - ownerTop) >= 2) hide();
    },
    { passive: true, capture: true },
  );
  addEventListener(
    'pointerdown',
    e => {
      if (isOpen() && !owner.contains(e.target)) hide();
    },
    true,
  );
  addEventListener(
    'keydown',
    e => {
      if (e.key === 'Escape' && isOpen()) {
        hide();
        e.stopPropagation();
      } // Esc 한 번은 툴팁만 닫는다
    },
    true,
  );

  return { show, move, hide, time, owns: el => owner === el };
})();
