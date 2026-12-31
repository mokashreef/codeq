import { describe, it, expect } from 'vitest';
import { renderMarkdown } from '../src/ui/markdown.js';

describe('Markdown Renderer', () => {
  it('renders bold and italic text properly', () => {
    const md = '**نص غامق** و *نص مائل*';
    const html = renderMarkdown(md);
    expect(html).toContain('<strong>نص غامق</strong>');
    expect(html).toContain('<em>نص مائل</em>');
  });

  it('renders code blocks with language badge and copy button', () => {
    const md = '```javascript\nconst x = 42;\nconsole.log(x);\n```';
    const html = renderMarkdown(md);

    expect(html).toContain('code-block-wrapper');
    expect(html).toContain('code-lang-badge');
    expect(html).toContain('btn-copy-code');
    expect(html).toContain('language-javascript');
    expect(html).toContain(encodeURIComponent('const x = 42;\nconsole.log(x);'));
  });

  it('renders markdown tables with container', () => {
    const md = `
| المعيار | القيمة |
| :--- | :--- |
| المعالج | WebGPU |
| التكلفة | مجاني |
    `.trim();
    const html = renderMarkdown(md);
    expect(html).toContain('table-container');
    expect(html).toContain('markdown-table');
    expect(html).toContain('WebGPU');
    expect(html).toContain('مجاني');
  });

  it('renders links with rel="noopener noreferrer" and target="_blank"', () => {
    const md = '[رابط المستودع](https://github.com/mokashreef/codeq)';
    const html = renderMarkdown(md);
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('https://github.com/mokashreef/codeq');
  });

  it('handles empty input gracefully', () => {
    expect(renderMarkdown('')).toBe('');
    expect(renderMarkdown(null)).toBe('');
  });
});

describe('Markdown XSS sanitisation', () => {
  it.each([
    '<img src=x onerror=alert(1)>',
    '<script>alert(1)</script>hi',
    '<svg onload=alert(1)><circle /></svg>hi',
    '<iframe src="https://evil.example"></iframe>hi',
    '<math><mtext><script>alert(1)</script></mtext></math>hi',
    '<details open ontoggle=alert(1)>x</details>',
    '<p style="position:fixed;inset:0" onclick=alert(1)>x</p>',
    '<form><button formaction="javascript:alert(1)">x</button></form>',
    '<a href="JaVaScRiPt:alert(1)">x</a>',
    '<a href="&#x6a;avascript:alert(1)">x</a>',
    '<a href=" java\tscript:alert(1)">x</a>',
    '<img src="x" srcset="javascript:alert(1)">',
  ])('neutralises raw HTML payload: %s', (payload) => {
    const html = renderMarkdown(payload);
    expect(html).not.toMatch(/on\w+\s*=/i);
    expect(html).not.toMatch(/<script|<svg|<iframe|<math|<form/i);
    expect(html.toLowerCase()).not.toContain('javascript:');
    expect(html).not.toContain('style=');
    expect(html).not.toContain('srcset');
    expect(html).not.toContain('formaction');
  });

  it.each([
    '[x](javascript:alert(1))',
    '[x](JaVaScRiPt:alert(1))',
    '[x](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)',
    '[x](vbscript:msgbox(1))',
    '[x](file:///etc/passwd)',
  ])('drops dangerous link scheme but keeps label: %s', (md) => {
    const html = renderMarkdown(md);
    expect(html).toContain('x');
    expect(html).not.toContain('<a ');
    expect(html.toLowerCase()).not.toMatch(/javascript:|vbscript:|data:text|file:/);
  });

  it.each([
    '![x](javascript:alert(1))',
    '![x](data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+)',
    '![x](data:text/html,<script>alert(1)</script>)',
  ])('drops dangerous image scheme: %s', (md) => {
    const html = renderMarkdown(md);
    expect(html).not.toContain('<img');
    expect(html.toLowerCase()).not.toMatch(/javascript:|data:/);
  });

  it('sanitises HTML inside table cells', () => {
    const html = renderMarkdown('| a |\n| - |\n| <img src=x onerror=alert(1)> |');
    expect(html).toContain('markdown-table');
    expect(html).not.toContain('onerror');
  });

  it('keeps code-block contents escaped, not executed', () => {
    const html = renderMarkdown('```html\n<script>alert(1)</script>\n```');
    expect(html).toContain('code-block-wrapper');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;');
  });

  it('keeps legitimate links, images and markdown intact', () => {
    const html = renderMarkdown([
      '# عنوان',
      '**غامق** و [موقع](https://example.com/?a=1&b=2 "عنوان") و [بريد](mailto:a@example.com)',
      '[نسبي](/docs/page) و [قسم](#section) و [هاتف](tel:+962700000000)',
      '![صورة](https://example.com/a.png)',
      '![بيانات](data:image/png;base64,iVBORw0KGgo=)',
      '- [x] مهمة منجزة',
      '> اقتباس مع <kbd>Ctrl</kbd>',
    ].join('\n\n'));
    expect(html).toContain('<h1>عنوان</h1>');
    expect(html).toContain('<strong>غامق</strong>');
    expect(html).toContain('href="https://example.com/?a=1&amp;b=2"');
    expect(html).toContain('title="عنوان"');
    expect(html).toContain('href="mailto:a@example.com"');
    expect(html).toContain('href="/docs/page"');
    expect(html).toContain('href="#section"');
    expect(html).toContain('href="tel:+962700000000"');
    expect(html).toContain('<img src="https://example.com/a.png" alt="صورة">');
    expect(html).toContain('src="data:image/png;base64,iVBORw0KGgo="');
    expect(html).toContain('type="checkbox"');
    expect(html).toContain('<kbd>Ctrl</kbd>');
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it('balances unclosed raw HTML instead of breaking out of the container', () => {
    const html = renderMarkdown('<div><strong>نص');
    expect(html).toContain('<strong>نص</strong></div>');
    expect(renderMarkdown('نص </div></p> زائد')).not.toContain('</div>');
  });
});
