import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { TimeSeriesChart } from '../../src/design-system/components/data-display/time-series-chart';

const THEME = readFileSync(join(import.meta.dir, '../../src/design-system/theme.css'), 'utf8');
const DARK = THEME.slice(THEME.indexOf('\n.dark {'), THEME.indexOf('\n:root {'));

const linearOf = (hex: string) =>
  [1, 3, 5].map((at) => {
    const c = parseInt(hex.slice(at, at + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
const luminanceOf = ([r, g, b]: number[]) => 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;

function oklabOf([r, g, b]: number[]): number[] {
  const l = Math.cbrt(0.4122214708 * r! + 0.5363325363 * g! + 0.0514459929 * b!);
  const m = Math.cbrt(0.2119034982 * r! + 0.6806995451 * g! + 0.1073969566 * b!);
  const s = Math.cbrt(0.0883024619 * r! + 0.2817188376 * g! + 0.6299787005 * b!);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function linearOfOklab([L, a, b]: number[]): number[] {
  const l = (L! + 0.3963377774 * a! + 0.2158037573 * b!) ** 3;
  const m = (L! - 0.1055613458 * a! - 0.0638541728 * b!) ** 3;
  const s = (L! - 0.0894841775 * a! - 1.291485548 * b!) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((c) => Math.min(1, Math.max(0, c)));
}

test('the chart draws its grid and its points with the tokens of the theme, so both follow the appearance', () => {
  const chart = renderToStaticMarkup(
    <TimeSeriesChart
      series={[
        { label: 'lun.', value: 2 },
        { label: 'mar.', value: 5 },
      ]}
    />,
  );
  expect(chart).toContain('stroke="var(--border)"');
  expect(chart).toContain('fill="var(--card)"');
  expect(chart).not.toMatch(/#eef0f3|fill="#fff"/i);
});

test('on a dark card the line of a chart reads at 3:1 at least, whatever the brand colour', () => {
  const share = Number(
    DARK.match(/--chart-1: color-mix\(in oklab, var\(--primary\) (\d+)%, white\);/)?.[1],
  );
  expect(share).toBeGreaterThan(0);
  const card = luminanceOf(linearOf(DARK.match(/--card: (#[0-9a-f]{6});/)?.[1] ?? ''));
  const white = oklabOf([1, 1, 1]);
  const steps = ['00', '33', '66', '99', 'cc', 'ff'];
  // The old « Ink » preset, then every colour of a 6-step cube.
  const accents = [
    '#111827',
    ...steps.flatMap((r) => steps.flatMap((g) => steps.map((b) => `#${r}${g}${b}`))),
  ];
  for (const accent of accents) {
    const mixed = oklabOf(linearOf(accent)).map(
      (c, i) => (c * share + white[i]! * (100 - share)) / 100,
    );
    const line = luminanceOf(linearOfOklab(mixed));
    expect((Math.max(line, card) + 0.05) / (Math.min(line, card) + 0.05)).toBeGreaterThanOrEqual(3);
  }
});
