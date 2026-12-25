const MARK_COLORS = { removed: '#e5484d', added: '#30a46c' };

const bar = (y, width, fill) => [
  'rect',
  { x: '4.5', y: String(y), width: String(width), height: '4', rx: '1.5', ...fill, stroke: 'none' },
];

export const MARK = [
  bar(4, 10, { fill: 'currentColor', 'fill-opacity': '0.35' }),
  bar(10, 15, { fill: MARK_COLORS.removed }),
  bar(16, 12, { fill: MARK_COLORS.added }),
];
