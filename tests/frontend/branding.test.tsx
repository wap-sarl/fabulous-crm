import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { Logo } from '../../src/design-system/components/brand/logo';
import { DEFAULT_PRIMARY_COLOR } from '../../src/lib/brand';
import { applyPrimaryColor } from '../../src/widgets/config/applyThemeColor';

const THEME = readFileSync(join(import.meta.dir, '../../src/design-system/theme.css'), 'utf8');

describe('Fabulous CRM branding', () => {
  test('uses the complete wordmark on both backgrounds without a workspace brand', () => {
    const logo = renderToStaticMarkup(<Logo label="" />);
    expect(logo).toContain('src="/fabulous-crm.svg"');
    expect(logo).toContain('src="/fabulous-crm-light.svg"');
    expect(logo).toContain('dark:hidden');
    expect(logo).toContain('dark:block');
    expect(logo).toContain('alt="Fabulous CRM"');
    expect(renderToStaticMarkup(<Logo variant="light" label="Fabulous CRM" />)).toContain(
      'src="/fabulous-crm-light.svg"',
    );
  });

  test('keeps the organisation name alongside its uploaded mark or the default icon', () => {
    const fallback = renderToStaticMarkup(<Logo label="Atelier Nord" src={null} />);
    expect(fallback).toContain('src="/favicon.svg"');
    expect(fallback).toContain('Atelier Nord');
    const custom = renderToStaticMarkup(<Logo label="Atelier Nord" src="/atelier.svg" />);
    expect(custom).toContain('src="/atelier.svg"');
    expect(custom).toContain('Atelier Nord');
    expect(custom).not.toContain('Fabulous CRM');
    expect(custom).not.toContain('favicon.svg');
  });

  test('the default accent the code names is the one the stylesheet paints', () => {
    expect(THEME.match(/--primary: (#[0-9a-f]{6});/)?.[1]).toBe(DEFAULT_PRIMARY_COLOR);
  });

  test('a link is underlined at rest: graphite on graphite text, its colour alone does not show it', () => {
    const link = THEME.slice(THEME.indexOf('@utility text-link {'));
    expect(link.slice(0, link.indexOf('\n}\n'))).toContain('text-decoration-line: underline;');
  });

  test('selecting Graphite after a custom accent restores the complete CSS palette', () => {
    const styles = new Map<string, string>();
    const style = {
      setProperty: (key: string, value: string) => styles.set(key, value),
      removeProperty: (key: string) => styles.delete(key),
    };
    const original = Object.getOwnPropertyDescriptor(globalThis, 'document');
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: { documentElement: { style } },
    });
    try {
      applyPrimaryColor('#007a60');
      expect(styles.get('--primary')).toBe('#007a60');
      expect(styles.get('--primary-foreground')).toBe('#ffffff');
      expect(styles.has('--brand-point')).toBe(true);
      applyPrimaryColor('#ffb000');
      expect(styles.get('--primary-foreground')).toBe('#000000');
      applyPrimaryColor(DEFAULT_PRIMARY_COLOR);
      expect(styles.size).toBe(0);
    } finally {
      if (original) Object.defineProperty(globalThis, 'document', original);
      else Reflect.deleteProperty(globalThis, 'document');
    }
  });
});
