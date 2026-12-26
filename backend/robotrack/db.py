"""SQLite 存储：实验、赛道、算法版本、排行榜、参数方案"""
from __future__ import annotations

import json
import os
import sqlite3
import sys
import threading
import zlib
from pathlib import Path


def data_dir() -> Path:
    d = os.environ.get("ROBOTRACK_DATA")
    if d:
        p = Path(d)
    elif getattr(sys, "frozen", False):
        p = Path(sys.executable).parent / "data"
    else:
        p = Path(__file__).resolve().parents[2] / "data"
    p.mkdir(parents=True, exist_ok=True)
    return p


SCHEMA = """
create table if not exists runs(id integer primary key, name text, created text default (datetime('now','localtime')), track text, summary text, data blob);
create table if not exists tracks(id text primary key, name text, updated text default (datetime('now','localtime')), data text);
create table if not exists algos(id integer primary key, name text unique, created text default (datetime('now','localtime')));
create table if not exists versions(id integer primary key, algo_id integer references algos(id) on delete cascade, code text, caps text, note text, created text default (datetime('now','localtime')));
create table if not exists scores(id integer primary key, track_id text, track text, car text, algo text, mode text, laps integer, time real, penalty real, total real, run_id integer, car_id text, created text default (datetime('now','localtime')));
create table if not exists presets(id integer primary key, name text, algo text, params text, note text, created text default (datetime('now','localtime')));
create index if not exists ix_scores on scores(track_id, laps, total);
"""


class DB:
    def __init__(self, path: str | None = None) -> None:
        self.con = sqlite3.connect(path or str(data_dir() / "robotrack.db"), check_same_thread=False)
        self.con.row_factory = sqlite3.Row
        self.con.execute("pragma foreign_keys=on")
        self.lock = threading.Lock()
        self.con.executescript(SCHEMA)

    def all(self, q: str, *a) -> list[dict]:
        with self.lock:
            return [dict(r) for r in self.con.execute(q, a)]

    def one(self, q: str, *a) -> dict | None:
        r = self.all(q, *a)
        return r[0] if r else None

    def run(self, q: str, *a) -> int:
        with self.lock, self.con:
            return self.con.execute(q, a).lastrowid

    # ---- 实验
    def add_run(self, rec: dict) -> int:
        cars = {c["id"]: c for c in rec["config"]["cars"]}
        summ = [dict(id=c["id"], name=cars[c["id"]]["name"], algo=cars[c["id"]]["algo"], params=cars[c["id"]]["params"], status=c["status"], metrics=c["metrics"]) for c in rec["cars"]]
        blob = zlib.compress(json.dumps(rec, ensure_ascii=False).encode(), 6)
        return self.run("insert into runs(name,track,summary,data) values(?,?,?,?)", rec["name"], rec["config"]["track"]["name"], json.dumps(summ, ensure_ascii=False), blob)

    def get_run(self, i: int) -> dict | None:
        r = self.one("select * from runs where id=?", i)
        if not r:
            return None
        d = json.loads(zlib.decompress(r["data"]))
        d.update(id=r["id"], created=r["created"])
        return d
