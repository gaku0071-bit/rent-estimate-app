import ast
import json
import re
import subprocess
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import parse_qsl, urlsplit


tree = ast.parse(Path(__file__).with_name('capture_chrome_mac.py').read_text(encoding='utf-8-sig'))
function = next(node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == 'activate_realpro_result_tab')
url = 'https://www.realnetpro.com/main.php?method=estate&display=building&key=addr&odr=asc'
moves = []
scope = {
    'realpro_candidate_indexes': lambda index: [index],
    'set_active_tab': lambda index: None,
    'time': SimpleNamespace(sleep=lambda seconds: None),
    'read_current_tab_info': lambda: {'url': url},
    'bridge_tab_info': lambda index: {'url': url},
    'parse_qsl': parse_qsl, 'urlsplit': urlsplit,
    'move_realpro_to_page': moves.append,
    'wait_for_page_text_ready': lambda seconds: None,
    'realpro_page_status': lambda: {'isResultPage': True, 'url': url},
}
exec(compile(ast.Module(body=[function], type_ignores=[]), '<actual-function>', 'exec'), scope)
activate = scope['activate_realpro_result_tab']
activate(2, 21, reuse_list_page=True)
assert moves == [], 'Lightweight chunk must not navigate the live tab'
activate(2, 21)
assert moves == [21], 'Legacy DOM acquisition must still navigate'
moves.clear()
url = 'https://www.realnetpro.com/main.php?method=estate&display=building'
activate(2, 21, reuse_list_page=True)
assert moves == [21], 'Unsorted results must still be normalized'
print('PASS: lightweight chunk reuses sorted list; legacy and sort validation preserved')

clock = [0.0]
cancelled = []
def evaluate(script):
    if 'void (async' in script:
        assert 'captureControl.controllers' in script
        return ''
    if 'Cancel?.()' in script:
        cancelled.append(True)
        return ''
    if clock[0] < 100:
        return json.dumps({'status': 'running', 'completedPages': 12, 'totalPages': 20})
    return json.dumps({'status': 'done', 'maxPage': 74, 'pageResults': [
        {'pageIndex': 20, 'rooms': [{'realproRoomId': '123'}], 'pageUrl': url}
    ]})

fn = next(node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == 'capture_realpro_parallel_pages')
scope.update({
    'json': json, 're': re, 'REALPRO_STATUS_HELPERS_JS': '',
    'run_chrome_javascript': evaluate,
    'time': SimpleNamespace(time=lambda: clock[0], sleep=lambda seconds: clock.__setitem__(0, clock[0] + seconds)),
    'merge_text_snapshots': lambda parts: '\n'.join(parts),
})
exec(compile(ast.Module(body=[fn], type_ignores=[]), '<actual-fetch>', 'exec'), scope)
rooms, pages, text = scope['capture_realpro_parallel_pages'](20, list(range(21, 41)))
assert clock[0] == 100 and len(rooms) == 1 and not cancelled

def fail_fetch(*args, **kwargs):
    raise ValueError('リアプロ並列取得がタイムアウトしました。')

scope.update({'capture_realpro_parallel_pages': fail_fetch, 'subprocess': subprocess})
fn = next(node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == 'capture_realpro_dom_rooms')
exec(compile(ast.Module(body=[fn], type_ignores=[]), '<actual-fallback>', 'exec'), scope)
try:
    scope['capture_realpro_dom_rooms'](20, capture_details=False)
    raise AssertionError('Expected stop without DOM fallback')
except ValueError as error:
    assert '軽量取得を停止' in str(error)
print('PASS: progress beyond 90 seconds completes; lightweight failure never starts competing DOM fallback')
