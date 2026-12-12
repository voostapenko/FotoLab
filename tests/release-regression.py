"""Run on an isolated local FotoLab server. Requires Playwright for Python and Pillow."""
import argparse
import hashlib
import io
import os
import random
import struct
import time
import uuid
import zlib
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import urlparse

from PIL import Image
from playwright.sync_api import expect, sync_playwright

from check import Client, payload

MESSAGE = ('Не вдалося підтвердити збереження. Залиште вкладку відкритою '
           'та повторіть спробу після відновлення з’єднання.')


def png_bytes(image):
    stream = io.BytesIO()
    image.save(stream, format='PNG')
    return stream.getvalue()


def padded_png(data, length):
    content = b'Comment\0' + bytes(length - len(data) - 20)
    chunk = b'tEXt' + content
    result = data[:-12] + struct.pack('>I', len(content)) + chunk + struct.pack('>I', zlib.crc32(chunk)) + data[-12:]
    assert len(result) == length
    return result


def concurrent_creates(url):
    client = Client(SimpleNamespace(url=url))
    assert client.call('POST', 'account/register', {'email': f'parallel{time.time_ns()}@example.test',
                                                     'password': 'DemoTest42!'})[0] == 200
    data = dict(payload(), creationId=str(uuid.uuid4()))
    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(lambda _: client.call('POST', 'projects', data), range(2)))
    assert sorted(status for status, _ in results) == [200, 201]
    assert len({record['id'] for _, record in results}) == 1
    print('PASS concurrent creation', flush=True)


def verify(browser, url, noise, small):
    ctx = browser.new_context(viewport={'width': 390, 'height': 844})
    page = ctx.new_page()
    page.set_default_timeout(30000)
    page.on('dialog', lambda dialog: dialog.accept())
    page.goto(url)
    def button(label):
        return page.get_by_role('button', name=label, exact=True)
    def field(label):
        return page.get_by_label(label, exact=True)
    def pixels(canvas):
        return canvas.evaluate("""async c => Array.from(new Uint8Array(await crypto.subtle.digest(
            'SHA-256',c.getContext('2d').getImageData(0,0,c.width,c.height).data)))""")
    email = f'qa{time.time_ns()}@example.test'
    button('Увійти').click()
    button('Створити акаунт').click()
    field('Email').fill(email)
    field('Пароль').fill('DemoTest42!')
    button('Зареєструватися').click()
    expect(button(email)).to_be_visible()
    upload = page.locator('input[type=file]').first
    canvas = page.locator('canvas')
    for name, data in [('noise', noise), ('below', padded_png(small, 19999999)),
                       ('edge', padded_png(small, 20000000))]:
        upload.set_input_files({'name': name+'.png', 'mimeType': 'image/png', 'buffer': data})
        expect(field('Назва проєкту')).to_have_value(name)
        button('Текст').click()
        field('Підпис').fill('BEFORE')
        canvas.click(position={'x': 35, 'y': 45})
        expect(button('BEFORE')).to_be_visible()
        before = pixels(canvas)
        if name == 'edge':
            upload.set_input_files({'name':'over.png','mimeType':'image/png','buffer':padded_png(small,20000001)})
            expect(page.get_by_role('alert')).to_contain_text('20 МБ')
            assert pixels(canvas) == before
        if name == 'below':
            ctx.set_offline(True)
            button('Зберегти').click()
            expect(page.get_by_role('alert')).to_contain_text(MESSAGE)
            ctx.set_offline(False)
            expect(button('Зберегти')).to_be_enabled()
            assert pixels(canvas) == before
        if name != 'noise':
            committed = []
            def lose_response(route):
                response = route.fetch()
                committed.append(response.json()['id'])
                assert response.status == 201
                route.abort('connectionreset')
            page.route('**/api/projects', lose_response, times=1)
            button('Зберегти').click()
            expect(page.get_by_role('alert')).to_contain_text(MESSAGE)
            expect(button('Зберегти')).to_be_enabled()
            assert len(committed) == 1 and pixels(canvas) == before
            if name == 'edge':
                field('Текст шару').fill('AFTER')
                field('Текст шару').blur()
                before = pixels(canvas)
        button('Зберегти').click()
        expect(page.get_by_text('Проєкт збережено.')).to_be_visible(timeout=30000)
        page.reload()
        button('Каталог').click()
        expect(button(name)).to_have_count(1)
        tab = ctx.new_page()
        tab.goto(url)
        tab.get_by_role('button',name='Каталог',exact=True).click()
        tab.get_by_role('button',name=name,exact=True).click()
        expect(tab.get_by_text('Проєкт відкрито.')).to_be_visible()
        assert pixels(tab.locator('canvas')) == before
        tab.close()
        button(name).click()
        expect(page.get_by_text('Проєкт відкрито.')).to_be_visible()
        button('AFTER' if name=='edge' else 'BEFORE').click()
        expect(field('Текст шару')).to_be_editable()
        if name=='noise':
            button('Експорт').click()
            button('PNG').click()
            with page.expect_download() as dl:
                button('Завантажити файл').click()
            with Image.open(dl.value.path()) as image:
                assert image.size == (2048,2048)
                assert list(hashlib.sha256(image.convert('RGBA').tobytes()).digest()) == before
        print('PASS', name, len(data), browser.version, flush=True)
    upload.set_input_files({'name':'retry.png','mimeType':'image/png','buffer':small})
    expect(field('Назва проєкту')).to_have_value('retry')
    button('Зберегти').dblclick()
    expect(page.get_by_text('Проєкт збережено.')).to_be_visible(timeout=30000)
    assert len(ctx.request.get(url+'/api/projects').json()) == 4
    ctx.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('url')
    parser.add_argument('engine', choices=['chromium','webkit'])
    parser.add_argument('--noise', type=Path)
    args = parser.parse_args()
    assert urlparse(args.url).hostname in ('localhost','127.0.0.1')
    noise = args.noise.read_bytes() if args.noise else png_bytes(Image.frombytes(
        'RGB',(2048,2048),random.Random(42).randbytes(2048*2048*3)))
    fixture = Image.new('RGBA', (800, 600), (20, 120, 80, 255))
    fixture.paste((0, 0, 0, 0), (300, 200, 500, 400))
    small = png_bytes(fixture)
    concurrent_creates(args.url)
    with sync_playwright() as pw:
        browser = getattr(pw,args.engine).launch(executable_path=os.getenv('BROWSER_BINARY'))
        verify(browser,args.url,noise,small)
        browser.close()
