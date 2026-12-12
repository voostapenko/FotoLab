const playwright = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const path = require("node:path");
const [origin, engine] = process.argv.slice(2);
if (
  !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) ||
  !["chromium", "webkit"].includes(engine)
)
  throw Error("Start with check.py --browser");
const assert = require("node:assert/strict"),
  fs = require("node:fs");
(async () => {
  const b = await playwright[engine].launch({
    headless: true,
    executablePath:
      engine === "chromium"
        ? process.env.CHROME_BINARY
        : process.env.WEBKIT_BINARY,
  });
  try {
    const ctx = await b.newContext({ viewport: { width: 1370, height: 890 } }),
      page = await ctx.newPage();
    page.setDefaultTimeout(7000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("dialog", (d) => d.accept());
    const btn = (n) => page.getByRole("button", { name: n, exact: true }),
      can = page.locator("canvas"),
      title = page.getByRole("textbox", { name: "Назва проєкту" });
    await page.goto(origin);
    await page
      .getByRole("heading", { name: "Фотостудія", exact: true })
      .waitFor();
    await btn("Каталог").click();
    await page.getByRole("heading", { name: "Особистий каталог" }).waitFor();
    await page.goBack();
    await page
      .getByRole("heading", { name: "Фотостудія", exact: true })
      .waitFor();
    await btn("Відкрити редактор").click();
    await btn("Експорт").waitFor();
    await can.waitFor();
    await page.waitForFunction(
      () => document.querySelector("canvas").width === 640,
    );
    const base = page.locator("input[type=file]").first();
    const initial = await can.evaluate((c) => c.toDataURL());
    await base.setInputFiles({
      name: "broken.png",
      mimeType: "image/png",
      buffer: Buffer.from("ordinary text"),
    });
    await page
      .getByRole("alert")
      .getByText("Вміст файлу не відповідає формату зображення.", {
        exact: false,
      })
      .waitFor();
    assert.equal((await can.evaluate((c) => c.toDataURL())) === initial, true);
    await title.fill("   ");
    await title.press("Tab");
    assert.equal(await title.inputValue(), "Перед стартом");

    await page
      .locator("input[type=file]")
      .first()
      .setInputFiles(path.resolve(__dirname, "../client/public/launch.jpg"));
    await page.getByText("Фото імпортовано.").waitFor();
    await btn("Головна").click();
    await btn("Продовжити редагування").click();
    assert.equal(await title.inputValue(), "launch");
    await title.fill("Орбіта");
    await title.press("Tab");
    await btn("Нуар").click();
    const fixture = await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = 100;
      c.height = 80;
      const g = c.getContext("2d");
      g.fillStyle = "#fa6398";
      g.fillRect(7, 5, 86, 70);
      return c.toDataURL("image/png").split(",")[1];
    });
    let pick = page.waitForEvent("filechooser");
    await btn("Додати фото").click();
    await (
      await pick
    ).setFiles({
      name: "Вставка.png",
      mimeType: "image/png",
      buffer: Buffer.from(fixture, "base64"),
    });
    await page.getByText("Фото додано окремим шаром.").waitFor();
    const setRange = async (label, v) =>
      page.getByLabel(label, { exact: true }).evaluate((el, v) => {
        el.value = String(v);
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }, v);
    await setRange("Ширина фотошару", 195);
    await setRange("Непрозорість", 65);
    const beforeCopy = await can.evaluate(c => c.toDataURL());
    await btn("Дублювати шар").click();
    await page.getByText("Вставка (копія)", {exact:true}).first().waitFor();
    const withCopy = await can.evaluate(c => c.toDataURL());
    assert.notEqual(withCopy, beforeCopy);
    await btn("Скасувати").click();
    assert.equal(await can.evaluate(c => c.toDataURL()), beforeCopy);
    await btn("Повторити").click();
    assert.equal(await can.evaluate(c => c.toDataURL()), withCopy);
    await btn("Видалити шар").click();
    await page.getByText("Вставка", {exact:true}).first().click();
    const m = await can.boundingBox();
    await page.mouse.move(m.x + 80, m.y + 80);
    await page.mouse.down();
    await page.mouse.move(m.x + 65, m.y + 67, { steps: 4 });
    await page.mouse.up();
    const shown = await can.evaluate((c) => c.toDataURL());
    await btn("Приховати шар").click();
    assert.ok((await can.evaluate((c) => c.toDataURL())) !== shown);
    await btn("Показати шар").click();
    await btn("Видалити шар").click();
    await btn("Скасувати").click();
    assert.ok(
      (await can.evaluate((c) => c.toDataURL())) === shown,
      "photo recovered by undo",
    );
    await btn("Текст").click();
    await page.getByLabel("Підпис", { exact: true }).fill("Запуск");
    await can.click({ position: { x: 75, y: 50 } });
    await btn("Пензель").click();
    let r = await can.boundingBox();
    let drag = async (x, y, x1, y1) => {
      await page.mouse.move(r.x + x, r.y + y);
      await page.mouse.down();
      await page.mouse.move(r.x + x1, r.y + y1, { steps: 8 });
      await page.mouse.up();
    };
    await drag(120, 80, 180, 140);
    await btn("Скасувати").click();
    await btn("Повторити").click();
    await btn("Кадр").click();
    await can.scrollIntoViewIfNeeded();
    r = await can.boundingBox();
    await drag(20, 15, 360, 245);
    await btn("Обрізати за рамкою").click();
    await btn("90°").click();
    await btn("Дзеркало").click();
    await btn("Зберегти").click();
    await btn("Створити акаунт").click();
    const email = "qa" + Date.now() + "@example.org",
      password = "TestPass42_long";
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Пароль", { exact: true }).fill(password);
    await btn("Зареєструватися").click();
    await page.getByText("Проєкт збережено.").waitFor();
    let list = await (await ctx.request.get(origin + "/api/projects")).json();
    const id = list[0].id,
      h = { "X-FotoLab": "studio" };
    let saved = await (
      await ctx.request.get(origin + "/api/projects/" + id)
    ).json();
    assert.equal(saved.name, "Орбіта");
    assert.equal(saved.scene.layers.length, 3);
    assert.equal(saved.scene.turn, 1);
    assert.equal(saved.scene.saturation, 0);
    const photo = saved.scene.layers[0];
    assert.equal(photo.kind, "photo");
    assert.equal(photo.opacity, 65);
    assert.equal(photo.width, 195);
    assert.ok(photo.source.startsWith("data:image/png"));
    const before = await can.evaluate((c) => c.toDataURL());
    await page.reload();
    await btn("Каталог").click();
    await btn("Перегляд").click();
    await page
      .getByRole("dialog")
      .getByRole("link", { name: "Завантажити PNG" })
      .waitFor();
    const preview = await page.locator(".fullpreview").getAttribute("src");
    assert.equal(preview === before, true);
    await btn("Редагувати").click();
    await page.getByText("Проєкт відкрито.").waitFor();
    assert.ok(
      (await can.evaluate((c) => c.toDataURL())) === before,
      "saved render should match reopened project",
    );
    await btn("Запуск").click();
    const caption = page.getByLabel("Текст шару");
    await caption.fill(" ");
    await caption.blur();
    assert.equal(await caption.inputValue(), "Запуск");
    await page.getByLabel("Текст шару").fill("Новий напис");
    await page.getByLabel("Текст шару").press("Tab");
    await setRange("Розмір шару", 48);
    await page.getByLabel("Колір шару").fill("#3311cc");
    await btn("Шар вище").click();
    await btn("Зберегти").click();
    await page.getByText("Проєкт збережено.").waitFor();
    let current = await (
      await ctx.request.get(origin + "/api/projects/" + id)
    ).json();
    assert.equal(current.version, 2);
    assert.equal(current.scene.layers.at(-1).size, 48);
    assert.equal(current.scene.layers.at(-1).color, "#3311cc");
    assert.equal(current.scene.layers.at(-1).text, "Новий напис");
    for (const format of ["PNG", "JPEG"]) {
      await btn("Експорт").click();
      await btn(format).click();
      let download = page.waitForEvent("download");
      await btn("Завантажити файл").click();
      let d = await download,
        buf = fs.readFileSync(await d.path());
      assert.ok(buf.length > 1000);
      assert.equal(buf[0], format === "PNG" ? 137 : 255);
      const dimensions = await page.evaluate(
        async ({ data, mime }) => {
          const image = new Image();
          image.src = "data:image/" + mime + ";base64," + data;
          await image.decode();
          return [image.naturalWidth, image.naturalHeight];
        },
        { data: buf.toString("base64"), mime: format.toLowerCase() },
      );
      assert.deepEqual(
        dimensions,
        await can.evaluate((c) => [c.width, c.height]),
      );
    }
    const other = await b.newContext();
    assert.equal(
      (await other.request.get(origin + "/api/projects")).status(),
      401,
    );
    assert.equal(
      (
        await other.request.post(origin + "/api/account/register", {
          data: { email: "second" + email, password },
          headers: h,
        })
      ).status(),
      200,
    );
    for (const method of ["get", "put", "delete"]) {
      const opts = { headers: h };
      if (method === "put") opts.data = { ...saved, preview: list[0].preview };
      const res = await other.request[method](
        origin +
          "/api/projects/" +
          id +
          (method === "delete" ? "?version=1" : ""),
        opts,
      );
      assert.equal(res.status(), 404);
    }
    assert.equal(
      (
        await ctx.request.put(origin + "/api/projects/" + id, {
          headers: h,
          data: { ...saved, preview: list[0].preview },
        })
      ).status(),
      409,
    );
    assert.equal(
      (await ctx.request.post(origin + "/api/account/logout")).status(),
      403,
    );
    await btn("Зберегти як копію").click();
    await page.waitForFunction(
      () => document.querySelector(".docname input").value === "Орбіта — копія",
    );
    let gallery = await (
      await ctx.request.get(origin + "/api/projects")
    ).json();
    assert.equal(gallery.length, 2);
    const copy = gallery.find((c) => c.id !== id);
    assert.equal(copy.name, "Орбіта — копія");
    await title.fill("Альбом");
    await title.press("Tab");
    await btn("Зберегти").click();
    await page.waitForFunction(() =>
      document
        .querySelector(".docname small")
        .textContent.includes("Збережено"),
    );
    await btn("Каталог").click();
    const search = page.getByLabel("Пошук за назвою");
    await search.fill("  ОРБ  ");
    await page.waitForFunction(
      () => document.querySelectorAll(".openCard").length === 1,
    );
    assert.equal(await page.locator(".openCard").count(), 1);
    await search.fill("відсутній");
    await page.getByText("За цією назвою нічого не знайдено.").waitFor();
    await search.fill("");
    await page.getByLabel("Сортування").selectOption("name");
    await page.waitForFunction(
      () =>
        Array.from(document.querySelectorAll(".openCard strong"))
          .map((x) => x.textContent)
          .join("|") === "Альбом|Орбіта",
    );
    assert.deepEqual(await page.locator(".openCard strong").allTextContents(), [
      "Альбом",
      "Орбіта",
    ]);
    await btn("Альбом").click();
    await page.getByText("Проєкт відкрито.").waitFor();
    const modified = await (
      await ctx.request.get(origin + "/api/projects/" + id)
    ).json();
    assert.equal(modified.name, "Орбіта");
    assert.equal(modified.version, 2);
    const tab = await ctx.newPage();
    await tab.goto(origin);
    await tab.getByRole("button", { name: email, exact: true }).waitFor();
    await tab.getByRole("button", { name: "Каталог", exact: true }).click();
    await tab.getByRole("button", { name: "Альбом", exact: true }).click();
    await tab.getByText("Проєкт відкрито.").waitFor();
    await title.fill("Перший варіант");
    await title.blur();
    const savedResponse = page.waitForResponse(
      (r) => r.request().method() === "PUT",
    );
    await btn("Зберегти").click();
    assert.equal((await savedResponse).status(), 200);
    const tabTitle = tab.getByRole("textbox", { name: "Назва проєкту" });
    await tabTitle.fill("Другий варіант");
    await tabTitle.blur();
    await tab.getByRole("button", { name: "Зберегти", exact: true }).click();
    await tab
      .getByRole("alert")
      .getByText(/Версія змінилась/)
      .waitFor();
    await tab
      .getByRole("alert")
      .getByRole("button", { name: "Зберегти копію" })
      .click();
    await tab.waitForFunction(
      () =>
        document.querySelector(".docname input").value ===
        "Другий варіант — копія",
    );
    const variants = await (
      await ctx.request.get(origin + "/api/projects")
    ).json();
    assert.deepEqual(
      variants.map((x) => x.name).sort(),
      ["Орбіта", "Перший варіант", "Другий варіант — копія"].sort(),
    );
    await tab.close();
    await btn(email).click();
    await btn("Вийти з акаунта").click();
    await btn("Увійти").click();
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Пароль", { exact: true }).fill(password);
    await page.locator("form").getByRole("button", { name: "Увійти" }).click();
    await btn(email).waitFor();
    await btn("Каталог").click();
    await page.getByRole("button", { name: "Видалити проєкт" }).first().click();
    await page.waitForFunction(
      () => document.querySelectorAll(".openCard").length === 2,
    );
    await page.getByRole("button", { name: "Видалити проєкт" }).first().click();
    await page.waitForFunction(
      () => document.querySelectorAll(".openCard").length === 1,
    );
    await btn("Видалити проєкт").click();
    await page
      .getByRole("heading", { name: "Каталог поки порожній" })
      .waitFor();
    await btn("Налаштування").click();
    await page.getByLabel("Ім’я у студії").fill("Володимир");
    await page.getByLabel("Типовий формат експорту").selectOption("jpeg");
    await btn("Зберегти профіль").click();
    await page.getByText("Налаштування збережено.").waitFor();
    await page.reload();
    await page.waitForFunction(
      () =>
        document.querySelector("input[autocomplete=nickname]")?.value ===
        "Володимир",
    );
    assert.equal(
      await page.getByLabel("Типовий формат експорту").inputValue(),
      "jpeg",
    );
    await page.getByLabel("Поточний пароль", { exact: true }).fill(password);
    await page
      .getByLabel("Новий пароль", { exact: true })
      .fill("Replacement42!");
    await page.getByLabel("Повторіть новий пароль").fill("Mismatch42!");
    await btn("Змінити пароль").click();
    await page
      .getByRole("alert")
      .getByText(/Нові паролі не збігаються/)
      .waitFor();
    await page.getByLabel("Повторіть новий пароль").fill("Replacement42!");
    await btn("Змінити пароль").click();
    await page.getByText("Пароль змінено.").waitFor();
    await page.getByLabel("Email для входу").fill("updated" + email);
    await page.getByLabel("Пароль для зміни email").fill("Replacement42!");
    await btn("Змінити email").click();
    await page.getByText("Email оновлено.").waitFor();
    await btn("Редактор").click();
    const webp =
      "UklGRjwAAABXRUJQVlA4IDAAAADQAQCdASoQAAwAAUAmJaACdLoB+AADsAD+8ut//NgVzXPv9//S4P0uD9Lg/9KQAAA=";
    await base.setInputFiles({
      name: "Red.webp",
      mimeType: "image/webp",
      buffer: Buffer.from(webp, "base64"),
    });
    await page.waitForFunction(
      () => document.querySelector("canvas").width === 16,
    );
    await btn("Корекція").click();
    await btn("Нуар").click();
    const rgb = await can.evaluate((c) =>
      Array.from(c.getContext("2d").getImageData(0, 0, 1, 1).data),
    );
    assert.equal(rgb[0], rgb[1]);
    assert.equal(rgb[1], rgb[2]);
    await base.setInputFiles({
      name: "Прозоре.png",
      mimeType: "image/png",
      buffer: Buffer.from(fixture, "base64"),
    });
    await page.waitForFunction(
      () => document.querySelector("canvas").width === 100,
    );
    const transparent = await can.evaluate((c) => c.toDataURL());
    await btn("Кадр").click();
    await btn("90°").click();
    const dims = () => can.evaluate(c => [c.width, c.height]);
    assert.deepEqual(await dims(), [80, 100]);
    await page.getByLabel("Ширина кадру, px").fill("81");
    await btn("Обрізати по центру").click();
    assert.deepEqual(await dims(), [80, 100]);
    await page.getByLabel("Ширина кадру, px").fill("39");
    await page.getByLabel("Висота кадру, px").fill("61");
    await btn("Обрізати по центру").click();
    assert.deepEqual(await dims(), [39, 61]);
    await btn("Скасувати").click();
    assert.deepEqual(await dims(), [80, 100]);
    for (let i = 0; i < 3; i++) await btn("90°").click();
    for (let i = 0; i < 2; i++) await btn("Дзеркало").click();
    assert.ok((await can.evaluate((c) => c.toDataURL())) === transparent);
    for (const format of ["PNG", "JPEG"]) {
      await btn("Експорт").click();
      await btn(format).click();
      const downloading = page.waitForEvent("download");
      await btn("Завантажити файл").click();
      const file = await downloading;
      const data = fs.readFileSync(await file.path()).toString("base64");
      const corner = await page.evaluate(
        async ({ format, data }) => {
          const img = new Image();
          img.src = "data:image/" + format.toLowerCase() + ";base64," + data;
          await img.decode();
          const c = document.createElement("canvas");
          const g = c.getContext("2d");
          g.drawImage(img, 0, 0);
          return Array.from(g.getImageData(0, 0, 1, 1).data);
        },
        { format, data },
      );
      if (format === "PNG") assert.equal(corner[3], 0);
      else
        assert.ok(
          corner[3] === 255 && corner.slice(0, 3).every((v) => v >= 240),
        );
    }
    await base.setInputFiles({
      name: "large.jpg",
      mimeType: "image/jpeg",
      buffer: Buffer.alloc(20_000_001),
    });
    await page
      .getByRole("alert")
      .getByText(/Оберіть JPG/)
      .waitFor();
    assert.ok((await can.evaluate((c) => c.toDataURL())) === transparent);
    for (const clear of [true, false]) {
      await btn("Нове полотно").click();
      await page.getByLabel("Ширина, px").fill("2049");
      await btn("Створити полотно").click();
      assert.ok(await page.getByRole("dialog").isVisible());
      await page.getByLabel("Ширина, px").fill("96");
      await page.getByLabel("Висота, px").fill("64");
      if (!clear) {
        await page.getByLabel("Прозорий фон").uncheck();
        await page.getByLabel("Колір фону").fill("#224488");
      }
      await btn("Створити полотно").click();
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      assert.deepEqual(await can.evaluate(c => [c.width, c.height,
        ...c.getContext("2d").getImageData(0, 0, 1, 1).data]), 
        clear ? [96,64,0,0,0,0] : [96,64,34,68,136,255]);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    );
    assert.deepEqual(errors, []);
    console.log(
      engine +
        " PASS: invalid file/title, copy, search, sorting; editable photo layer, resize, move, alpha, visibility, deletion/undo, pixel-identical reopen; import, filters, text, brush, undo/redo, crop/rotate/mirror, register, save, reload, layers, PNG/JPEG, owner isolation, conflict detection, logout/login, deletion, mobile layout",
    );
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
