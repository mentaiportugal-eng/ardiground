import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { I18n } from './i18n';
import { PT_BR } from './i18n-pt-br';

describe('I18n', () => {
  let i18n: I18n;

  beforeEach(() => {
    i18n = TestBed.inject(I18n);
    i18n.lang.set('pt-BR');
  });

  afterEach(() => i18n.lang.set('en'));

  it('translates known interface text and leaves data alone', () => {
    expect(i18n.t('Sign out')).toBe('Sair');
    expect(i18n.t('ATmega328P')).toBe('ATmega328P');
  });

  it('keeps the spacing around a phrase joined to a value', () => {
    expect(i18n.t('Show properties of ')).toBe('Mostrar propriedades de ');
  });

  it('translates sentences with values in them, including the values', () => {
    expect(i18n.t('Lid could not be built.')).toBe('Não foi possível construir Tampa.');
    expect(i18n.t("This board can't be simulated yet. The built-in simulator runs ATmega328 boards only, but you can compile its code in the Code tab.")).toBe(
      'Esta placa ainda não pode ser simulada. O simulador embutido só roda placas ATmega328, mas você pode compilar o código dela na aba Código.',
    );
  });

  it('fills named values', () => {
    expect(i18n.t('Delete {name}?', { name: 'main.ino' })).toBe('Excluir main.ino?');
    i18n.lang.set('en');
    expect(i18n.t('Delete {name}?', { name: 'main.ino' })).toBe('Delete main.ino?');
  });

  it('has no empty translations', () => {
    expect(Object.entries(PT_BR).filter(([, text]) => !text.trim())).toEqual([]);
  });
});
