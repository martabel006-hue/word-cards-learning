# Карточки слов

Локальное учебное веб-приложение для хранения и повторения слов по карточкам. Приложение работает без сервера и без сборки: интерфейс открывается в браузере, а данные сохраняются в `localStorage`.

## Что реализовано

- Локальная регистрация и вход (учебный прототип, без сервера).
- Разделение данных между пользователями: у каждого аккаунта своя библиотека.
- Сохранение сессии после перезагрузки страницы и выход из аккаунта.
- Папки и подгруппы (один уровень вложенности: папка → подгруппа).
- Карточки со сторонами «лицевая / обратная» и необязательным примечанием.
- Просмотр всех карточек папки или выбранной подгруппы.
- Создание, редактирование и удаление папок, подгрупп и карточек.
- Тренировка в одном цикле:
  - карточка показывается лицевой стороной;
  - по кнопке «Показать ответ» открывается обратная сторона;
  - «Выучил» убирает карточку из текущего цикла;
  - «Отложить» возвращает карточку в конец цикла;
  - отложенные карточки возвращаются в следующих кругах того же цикла;
  - цикл можно завершить и продолжить позже.
- Экспорт и импорт библиотеки в JSON.
- Загрузка демонстрационной библиотеки.

Горячие клавиши в режиме повторения: `Пробел` — показать ответ, `Enter` — выучил, `D` — отложить.

## Авторизация и данные

- Авторизация локальная: логины и хеши паролей хранятся в `localStorage` браузера.
- Пароль не хранится в открытом виде: используется PBKDF2 (`PBKDF2-HMAC-SHA-256`, 600000 итераций, соль 16 байт) через Web Crypto API.
- Для регистрации и входа нужен безопасный контекст браузера: `http://localhost`, `http://127.0.0.1` или HTTPS.
- При первом запуске без старых данных первый зарегистрированный пользователь получает демонстрационную библиотеку. Следующие пользователи начинают с пустой библиотеки.
- Если в браузере уже есть старые данные приложения (`word-cards-app-v1`), при первой регистрации выполняется перенос в личную библиотеку пользователя; старый ключ не удаляется.
- Личные данные пользователя хранятся отдельно по ключу вида `word-cards-user-state-v1:<userId>`.

Подробнее о структуре данных: [DATA_STRUCTURE.md](./DATA_STRUCTURE.md).

## Запуск локально

Из папки проекта:

```bash
python3 -m http.server 8000
```

Откройте в браузере: <http://127.0.0.1:8000>

Можно использовать и `http://localhost:8000`. Для работы регистрации/входа не открывайте файл напрямую через `file://`, так как Web Crypto может быть недоступен в небезопасном контексте.

## Технологии

- HTML, CSS, JavaScript (без сборки и фреймворков).
- Bootstrap 5.3.9, подключён локально из `vendor/bootstrap/`.
- Browser APIs: `localStorage`, Web Crypto API, File API/Blob (для импорта и экспорта).

## Файлы проекта

- `index.html` — разметка приложения и экран авторизации.
- `styles.css` — стили интерфейса.
- `app.js` — логика библиотеки, тренировки, импорта/экспорта и работы с состоянием.
- `auth.js` — локальная авторизация, сессия, миграция старых данных.
- `auth-ui.js` — подключение форм входа/регистрации к интерфейсу.
- `vendor/bootstrap/` — локальные файлы Bootstrap 5.3.9.
- `PRD.md` — требования и границы продукта.
- `DESIGN.md` — описание фактического дизайна.
- `DATA_STRUCTURE.md` — описание структуры данных и ключей `localStorage`.
## Publication

The application is published using GitHub Pages and is available at:

https://martabel006-hue.github.io/word-cards-learning/

Source code:
https://github.com/martabel006-hue/word-cards-learning

## Automated Testing

Automated browser tests are implemented using Playwright.

The tests cover:
- User registration and session persistence after page reload.
- Validation of password confirmation during registration.
  - Creation of a flashcard and persistence of card data after page reload.

To run the tests locally:

1. Install Node.js.
2. Install project dependencies:

   npm install

3. Install Playwright Chromium:

   npx playwright install chromium

4. Run the tests:

   npm test

## Continuous Integration and Deployment

GitHub Actions automatically runs the Playwright tests when changes are pushed to the main branch or a pull request is created.

If the tests pass after a push to main, the application is automatically deployed to GitHub Pages.

## Limitations

This is an educational prototype. User accounts and application data are stored locally in the browser using localStorage. Authentication is not provided by a backend server, so the application should not be used to store sensitive information.
