"""Create a validated copy when a capture JSON has trailing bytes after a complete object."""

import argparse
import json
from pathlib import Path


def recover_capture(source: Path, destination: Path) -> dict:
    if source.resolve() == destination.resolve():
        raise ValueError("元ファイルへの上書きはできません。別の保存先を指定してください。")
    text = source.read_text(encoding="utf-8-sig")
    value, end = json.JSONDecoder().raw_decode(text.lstrip())
    tail = text.lstrip()[end:]
    if not tail.strip():
        raise ValueError("元ファイルは正常なJSONです。復旧コピーは不要です。")
    if not isinstance(value, dict):
        raise ValueError("取得データの形式が正しくありません。")
    realpro = value.get("realpro") or {}
    rooms = realpro.get("rooms")
    pages = realpro.get("pageCaptures")
    if not isinstance(rooms, list) or not rooms or not isinstance(pages, list) or not pages:
        raise ValueError("リアプロの部屋・ページ記録が不足しています。復旧しません。")
    payload = json.dumps(value, ensure_ascii=False, indent=2) + "\n"
    with destination.open("x", encoding="utf-8") as output:
        output.write(payload)
    return {
        "rooms": len(rooms),
        "pages": len(pages),
        "trailingCharacters": len(tail),
        "output": str(destination),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    print(json.dumps(recover_capture(args.source, args.destination), ensure_ascii=False))


if __name__ == "__main__":
    main()
