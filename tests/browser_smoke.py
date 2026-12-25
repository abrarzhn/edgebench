"""Browser-level regression checks against a running local HTTP server.
Run: python tests/browser_smoke.py http://127.0.0.1:8000/"""
from pathlib import Path
import csv
import json
import sys
import tempfile
from playwright.sync_api import sync_playwright, expect

URL = sys.argv[1] if len(sys.argv)>1 else 'http://127.0.0.1:8000/'
FIXTURES = Path(__file__).parent / 'fixtures'

with sync_playwright() as p:
    browser=p.chromium.launch(args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':1440,'height':1000},accept_downloads=True)
    errors=[]
    page.on('pageerror',lambda e: errors.append(str(e)))
    page.goto(URL)
    expect(page.locator('#status')).to_contain_text('366 historical')
    expect(page.locator('#comparison')).to_contain_text('1.89')
    page.locator('#fileInput').set_input_files([str(FIXTURES/'serving.json'),str(FIXTURES/'llama.json')])
    expect(page.locator('#status')).to_contain_text('Imported 2 runs')
    expect(page.locator('#benchmarkTab')).to_have_attribute('aria-selected','true')
    expect(page.locator('#plot')).to_contain_text('16')
    expect(page.locator('#comparison')).to_contain_text('model-q4')
    expect(page.locator('#comparison')).to_contain_text('Not available')
    select=page.locator('#chartControls select')
    select.select_option('llama_decode_tps')
    expect(page.locator('#plot')).to_contain_text('96')
    expect(page.locator('#chartTitle')).to_contain_text('Token generation throughput')
    select.select_option('vllm_p95_ttft_ms')
    expect(page.locator('#plot')).to_contain_text('195')
    # The separate benchmark CSV contains aggregate and derived data with units.
    with page.expect_download() as d:
        page.locator('#tableExport').click()
    assert 'benchmark' in d.value.suggested_filename
    data=Path(d.value.path()).read_text()
    rows=list(csv.DictReader(data.splitlines()))
    assert any(x['metric']=='vllm_p95_ttft_ms' and float(x['value'])==195 and x['unit']=='ms' and x['basis']=='computed' for x in rows)
    assert not any('DO_NOT_RETAIN' in x for x in data.splitlines())
    with page.expect_download() as d:
        page.locator('#chartExport').click()
    assert d.value.suggested_filename.endswith('.svg')
    assert '195' in Path(d.value.path()).read_text()
    # Session export preserves new/old imports; generated text is not retained.
    page.locator('#exportBtn').click()
    with page.expect_download() as d:
        page.locator('[data-export="json"]').click()
    with tempfile.TemporaryDirectory() as tmp:
        path=Path(tmp)/'session.json'
        d.value.save_as(path)
        session=json.loads(path.read_text())
        assert len(session['runs'])==7
        assert 'DO_NOT_RETAIN' not in path.read_text()
        page.locator('#clearBtn').click()
        page.locator('#fileInput').set_input_files(str(path))
        expect(page.locator('#status')).to_contain_text('Imported 7 runs')
        page.locator('#benchmarkTab').click()
        expect(page.locator('#comparison')).to_contain_text('model-q4')
    # Synthetic demo explicitly identified; original real archive is still valid.
    page.locator('#clearBtn').click()
    page.locator('#benchSampleBtn').click()
    expect(page.locator('#status')).to_contain_text('illustrative')
    expect(page.locator('#evidenceList')).to_contain_text('Synthetic')
    page.locator('#clearBtn').click()
    page.locator('#sampleBtn').click()
    expect(page.locator('#status')).to_contain_text('366 historical')
    page.locator('#ttftTab').click()
    expect(page.locator('#summary')).to_contain_text('Detected jumps')
    expect(page.locator('#summary')).to_contain_text('6')
    page.set_viewport_size({'width':390,'height':844})
    page.locator('#benchmarkTab').click()
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
    assert not errors, errors
    browser.close()
print('Browser workflow passed: original archive, mixed import, metric selection, CSV/SVG/session export and re-import, synthetic demo, mobile.')
