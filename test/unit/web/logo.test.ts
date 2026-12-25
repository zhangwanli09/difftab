import { describe, expect, it } from 'vitest';
import { faviconSvg, siteMarkSvg, svgDataUri } from '../../../scripts/logo.mjs';
import siteHtml from '../../../site/index.html?raw';
import indexHtml from '../../../src/web/index.html?raw';

describe.each([
  ['src/web/index.html', indexHtml],
  ['site/index.html', siteHtml],
])('%s 的 favicon 与生成脚本同步', (_, html) => {
  it('SVG 那条就是脚本此刻会生成的那条', () => {
    expect(html).toContain(`href="${svgDataUri(faviconSvg())}"`);
  });

  it('PNG 兜底排在 SVG 之前——浏览器取靠后的那条合适的', () => {
    expect(html.indexOf('href="data:image/png;base64,')).toBeLessThan(
      html.indexOf('href="data:image/svg+xml,'),
    );
  });
});

describe('site/index.html 的页眉符号与生成脚本同步', () => {
  it('就是脚本此刻会从几何生成的那枚', () => {
    expect(siteHtml).toContain(siteMarkSvg());
  });
});
