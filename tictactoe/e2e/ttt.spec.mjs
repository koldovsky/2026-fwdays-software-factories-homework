import { test, expect } from '@playwright/test';

const cell = (page, i) => page.locator(`[data-cell="${i}"]`);
const status = page => page.locator('[data-status]');
async function play(page, cells) { for (const i of cells) await cell(page, i).click(); }

test.beforeEach(async ({ page }) => { await page.goto('/'); });

test('R6 початковий стан: 9 порожніх клітинок і «Хід X»', async ({ page }) => {
  await expect(page.locator('[data-cell]')).toHaveCount(9);
  for (let i = 0; i < 9; i++) await expect(cell(page, i)).toHaveText('');
  await expect(status(page)).toHaveText('Хід X');
});

test('R1 R6 клік ставить X, потім O і оновлює статус', async ({ page }) => {
  await cell(page, 4).click();
  await expect(cell(page, 4)).toHaveText('X');
  await expect(status(page)).toHaveText('Хід O');
  await cell(page, 0).click();
  await expect(cell(page, 0)).toHaveText('O');
  await expect(status(page)).toHaveText('Хід X');
});

test('R2 клік по зайнятій клітинці нічого не змінює', async ({ page }) => {
  await cell(page, 4).click();
  await cell(page, 4).click();
  await expect(cell(page, 4)).toHaveText('X');
  await expect(status(page)).toHaveText('Хід O');
});

test('R3 R6 перемога X показує «Переміг X»', async ({ page }) => {
  await play(page, [0, 3, 1, 4, 2]);
  await expect(status(page)).toHaveText('Переміг X');
});

test('R3 R6 перемога O показує «Переміг O»', async ({ page }) => {
  await play(page, [0, 2, 1, 4, 8, 6]);
  await expect(status(page)).toHaveText('Переміг O');
});

test('R4 R6 нічия показує «Нічия»', async ({ page }) => {
  await play(page, [0, 1, 2, 4, 3, 5, 7, 6, 8]);
  await expect(status(page)).toHaveText('Нічия');
});

test('R5 після перемоги кліки ігноруються', async ({ page }) => {
  await play(page, [0, 3, 1, 4, 2, 8]);
  await expect(cell(page, 8)).toHaveText('');
  await expect(status(page)).toHaveText('Переміг X');
});

test('R6 «Нова гра» очищає поле й повертає «Хід X»', async ({ page }) => {
  await play(page, [0, 3, 1, 4, 2]);
  await page.locator('[data-new-game]').click();
  for (let i = 0; i < 9; i++) await expect(cell(page, i)).toHaveText('');
  await expect(status(page)).toHaveText('Хід X');
  await cell(page, 0).click();
  await expect(cell(page, 0)).toHaveText('X');
});
