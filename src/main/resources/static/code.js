// 예제 코드 색칠: <pre class="code">의 글자를 읽어 Java·JavaScript 문법에 맞게 색을 넣는다.
// 글자는 바꾸지 않는다(복사하면 원래 코드 그대로). 색은 common.css의 --code-* 변수
(() => {
  const KEYWORDS =
    'return|new|if|else|for|while|try|catch|throw|class|interface|extends|implements|record|' +
    'static|final|public|private|void|int|long|boolean|true|false|null|' +
    'const|let|var|await|async|function';
  const TOKEN = new RegExp(
    [
      /(?<comment>(?<!:)\/\/[^\n]*|\/\*[\s\S]*?\*\/|^#[^\n]*)/, // # 은 설정 파일의 주석
      /(?<string>"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')/,
      new RegExp(`(?<keyword>\\b(?:${KEYWORDS})\\b)`),
      /(?<number>\b\d[\d_]*(?:\.\d+)?L?\b)/,
      /(?<type>\b[A-Z]\w*)/,
      /(?<method>\b[a-z]\w*(?=\()|(?<=::)[a-z]\w*)/,
    ]
      .map(r => r.source)
      .join('|'),
    'gm',
  );

  function paint(pre) {
    const text = pre.textContent;
    const out = document.createDocumentFragment();
    let at = 0;
    for (const m of text.matchAll(TOKEN)) {
      out.append(text.slice(at, m.index));
      const span = out.appendChild(document.createElement('span'));
      span.className = 'c-' + Object.keys(m.groups).find(k => m.groups[k] !== undefined);
      span.textContent = m[0];
      at = m.index + m[0].length;
    }
    out.append(text.slice(at));
    pre.replaceChildren(out);
  }

  document.addEventListener('DOMContentLoaded', () =>
    document.querySelectorAll('pre.code').forEach(paint),
  );
})();
