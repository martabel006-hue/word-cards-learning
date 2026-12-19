import { test, expect } from '@playwright/test';

test('регистрация и сохранение сессии после перезагрузки', async ({ page }) => {
  await page.goto('/');

  await page.locator('#authTabRegister').click();

  await page.locator('#registerUsername').fill('student_test');
  await page.locator('#registerDisplayName').fill('Test Student');
  await page.locator('#registerPassword').fill('TestPassword123!');
  await page.locator('#registerPasswordConfirm').fill('TestPassword123!');

  await page.locator('#registerSubmitBtn').click();

  await expect(page.locator('#appShell')).toBeVisible();
  await expect(page.locator('#currentUserName')).toContainText('Test Student');

  await page.reload();

  await expect(page.locator('#appShell')).toBeVisible();
});

test('приложение показывает ошибку при несовпадении паролей', async ({ page }) => {
  await page.goto('/');

  await page.locator('#authTabRegister').click();

  await page.locator('#registerUsername').fill('student_test');
  await page.locator('#registerDisplayName').fill('Test Student');
  await page.locator('#registerPassword').fill('TestPassword123!');
  await page.locator('#registerPasswordConfirm').fill('DifferentPassword123!');

  await page.locator('#registerSubmitBtn').click();

  await expect(page.locator('#authMessage')).toContainText('Пароли не совпадают.');
  await expect(page.locator('#appShell')).toBeHidden();
});
