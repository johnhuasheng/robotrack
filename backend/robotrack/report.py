"""实验报告导出。所有数字来自实验记录中的仿真数据。"""
from __future__ import annotations

import csv
import io
import json
import os
import zipfile
from functools import lru_cache

import numpy as np

ALGO = dict(bang="基础逻辑判断寻迹", weighted="灰度加权平均寻迹", pd="PD 寻迹", pid="PID 寻迹", cascade="串级 PID 寻迹", vision="摄像头视觉寻迹", pursuit="Pure Pursuit 路径跟踪", stanley="Stanley 路径跟踪", lqr="LQR 控制", astar="A* 路径规划", dijkstra="Dijkstra 路径规划", avoid="超声波动态避障", python="Python 自定义代码")
PARAM = {"speed": "基础速度", "slow": "弯道减速系数", "accel": "加速度上限", "gapHold": "断线保持距离", "outMax": "最大输出", "iLimit": "积分限幅", "dTau": "微分滤波时间常数", "search": "搜索角速度", "period": "控制周期", "kp": "Kp", "ki": "Ki", "kd": "Kd", "small": "小转向量", "big": "大转向量", "incremental": "算式", "kpw": "内环 Kp", "kiw": "内环 Ki", "kh": "航向增益", "look": "前视距离", "kv": "速度前视系数", "alat": "侧向加速度上限", "k": "横向增益", "soft": "软化速度", "qe": "横向误差权重", "qh": "航向误差权重", "r": "控制权重", "horizon": "规划距离", "margin": "障碍膨胀", "trigger": "触发距离", "wait": "等待时间", "side": "绕行侧移"}
STATUS = dict(finished="完赛", dnf="未完成", running="中止", ready="未出发")
CN = dict(t="时间 s", x="x m", y="y m", yaw="航向 rad", steer="转向角 rad", v="实际速度 m/s", vTarget="目标速度 m/s", vL="左轮速度 m/s", vR="右轮速度 m/s", dev="赛道偏差 m", err="算法偏差", u="转向控制量 m/s", p="P 分量", i="I 分量", d="D 分量", batt="电池电压 V", current="电流 A", slip="滑移速度 m/s", prog="进度 m", ax="加速度x m/s2", ay="加速度y m/s2", gz="角速度 rad/s", roll="横滚 rad", pitch="俯仰 rad", encL="左编码器", encR="右编码器", sF="前超声 m", sL="左超声 m", sR="右超声 m", wa0="轮1转角", wa1="轮2转角", wa2="轮3转角", wa3="轮4转角")
VCN = [("length", "车身长度", 1000, "mm"), ("width", "车身宽度", 1000, "mm"), ("mass", "质量", 1, "kg"), ("wheelRadius", "轮胎半径", 1000, "mm"), ("trackWidth", "轮距", 1000, "mm"), ("wheelBase", "轴距", 1000, "mm"), ("motorRpm", "电机空载转速", 1, "rpm"), ("motorTorque", "电机堵转扭矩", 1000, "mN·m"), ("gearRatio", "减速比", 1, ""), ("mu", "轮胎摩擦系数", 1, "")]
COLORS = ["#2f7fe0", "#e8751a", "#2f9e63", "#c0508f", "#b8900f", "#7560c9", "#555f68", "#c8342b"]


@lru_cache
def cjk_font() -> tuple[str | None, int]:
    w = os.environ.get("WINDIR", r"C:\Windows")
    for p, i in [(rf"{w}\Fonts\msyh.ttc", 0), (rf"{w}\Fonts\simhei.ttf", 0), (rf"{w}\Fonts\simsun.ttc", 0), ("/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc", 0), ("/usr/share/fonts/truetype/wqy/wqy-microhei.ttc", 0), ("/System/Library/Fonts/STHeiti Light.ttc", 0)]:
        if os.path.exists(p):
            return p, i
    return None, 0


def rows(rec: dict, k: int) -> tuple[np.ndarray, list[str]]:
    c = rec["cars"][k]
    a = np.array(c["rows"], float).reshape(-1, c["stride"]) if c["rows"] else np.zeros((0, c["stride"]))
    a = a[a[:, 0] >= -1e-6]     # 去掉倒计时阶段
    return a, list(rec["fields"]) + [f"gray{i + 1}" for i in range(c["gray"])]


def car_cfg(rec: dict, k: int) -> dict:
    i = rec["cars"][k]["id"]
    return next(c for c in rec["config"]["cars"] if c["id"] == i)


def metric_rows(m: dict) -> list[tuple[str, str]]:
    return [("用时", f"{m['time']:.3f} s"), ("罚时", f"{m['penalty']:.1f} s"), ("行驶距离", f"{m['distance']:.2f} m"), ("平均速度", f"{m['avgSpeed']:.3f} m/s"), ("最大速度", f"{m['maxSpeed']:.3f} m/s"), ("平均绝对偏差", f"{m['mae'] * 1000:.1f} mm"), ("均方根误差", f"{m['rmse'] * 1000:.1f} mm"), ("最大偏差", f"{m['maxDev'] * 1000:.1f} mm"), ("脱轨次数", str(m["offTrack"])), ("碰撞次数", str(m["collisions"])), ("能耗", f"{m['energy']:.1f} J"), ("控制振荡", f"{m['oscillation']:.3f}")]


# -------------------------------------------------------------- 图
def figures(rec: dict, others: list[dict], dpi: int = 200) -> dict[str, bytes]:
    import matplotlib
    matplotlib.use("Agg")
    from matplotlib import font_manager
    from matplotlib.figure import Figure
    p, _ = cjk_font()
    fp = {}
    if p:
        font_manager.fontManager.addfont(p)
        fp = {"font.family": font_manager.FontProperties(fname=p).get_name()}
    out: dict[str, bytes] = {}
    names = [car_cfg(rec, k)["name"] for k in range(len(rec["cars"]))]
    with matplotlib.rc_context({**fp, "axes.unicode_minus": False, "axes.spines.top": False, "axes.spines.right": False, "axes.grid": True, "grid.color": "#e3e6e9", "grid.linewidth": 0.6, "font.size": 9}):
        def save(name, fig):
            b = io.BytesIO()
            fig.tight_layout()
            fig.savefig(b, dpi=dpi, format="png")
            out[name] = b.getvalue()

        def lines(name, title, ylab, sel, k=1.0):
            fig = Figure(figsize=(7.2, 2.7))
            ax = fig.add_subplot()
            j = 0
            for ci in range(len(rec["cars"])):
                a, f = rows(rec, ci)
                for key, lab in sel:
                    ax.plot(a[:, 0], a[:, f.index(key)] * k, lw=1, color=COLORS[j % 8], label=(names[ci] + " " if len(names) > 1 else "") + lab)
                    j += 1
            ax.set_xlabel("时间 / s")
            ax.set_ylabel(ylab)
            ax.set_title(title, loc="left", fontsize=10)
            if j > 1:
                ax.legend(fontsize=7, ncol=4, frameon=False)
            save(name, fig)

        tr = rec["config"]["track"]
        fig = Figure(figsize=(7.2, 7.2 * tr["board"]["h"] / tr["board"]["w"] * 0.95 + 0.5))
        ax = fig.add_subplot()
        for ci in range(len(rec["cars"])):
            a, _ = rows(rec, ci)
            ax.plot(a[:, 1], a[:, 2], lw=1.3, color=COLORS[ci % 8], label=names[ci])
        for r in others:
            if r["config"]["track"]["id"] != tr["id"]:
                continue
            a, _ = rows(r, 0)
            ax.plot(a[:, 1], a[:, 2], lw=0.9, ls="--", color="#8a949c", label=r["name"][:18])
        for kind, mk, col, lab in (("offtrack", "^", "#d79b00", "脱轨位置"), ("collision", "x", "#d0312d", "碰撞位置")):
            e = [q for q in rec["events"] if q["kind"] == kind and "x" in q]
            if e:
                ax.scatter([q["x"] for q in e], [q["y"] for q in e], marker=mk, c=col, s=42, zorder=5, label=lab)
        for o in tr["obstacles"]:
            ax.scatter([o["x"]], [o["y"]], marker="s", c="#444", s=30)
        ax.set_aspect("equal")
        ax.set_xlim(-tr["board"]["w"] / 2, tr["board"]["w"] / 2)
        ax.set_ylim(-tr["board"]["h"] / 2, tr["board"]["h"] / 2)
        ax.set_xlabel("x / m")
        ax.set_ylabel("y / m")
        ax.set_title("行驶轨迹", loc="left", fontsize=10)
        ax.legend(fontsize=7, frameon=False, ncol=4, loc="lower center")
        save("行驶轨迹", fig)
        lines("速度曲线", "速度曲线", "速度 / (m/s)", [("v", "实际速度"), ("vTarget", "目标速度")] if len(names) <= 2 else [("v", "")])
        lines("偏差曲线", "赛道偏差", "偏差 / mm", [("dev", "偏差")], 1000)
        lines("控制输出", "转向控制量", "控制量 / (m/s)", [("u", "控制量")])
        if len(names) <= 2:
            lines("PID分量", "PID 分量", "m/s", [("p", "P"), ("i", "I"), ("d", "D")])
        if others:
            fig = Figure(figsize=(7.2, 2.7))
            ax = fig.add_subplot()
            for j, r in enumerate([rec, *others]):
                a, f = rows(r, 0)
                ax.plot(a[:, 0], a[:, f.index("dev")] * 1000, lw=1, color=COLORS[j % 8], label=r["name"][:20])
            ax.set_xlabel("时间 / s")
            ax.set_ylabel("偏差 / mm")
            ax.set_title("实验对比：赛道偏差", loc="left", fontsize=10)
            ax.legend(fontsize=7, frameon=False)
            save("实验对比", fig)
    return out


# -------------------------------------------------------------- 内容
def sections(rec: dict, others: list[dict]) -> list[tuple[str, list[list[str]]]]:
    t = rec["config"]["track"]
    env = rec["config"]["env"]
    race = rec["config"]["race"]
    s: list[tuple[str, list[list[str]]]] = []
    # 起点到中心线的长度由记录的进度给出，仅在完赛时等于整圈
    s.append(("赛道与环境", [["赛道", t["name"]], ["类别与难度", f"{t['category']}，{t['difficulty']}/5"], ["场地尺寸", f"{t['board']['w']} × {t['board']['h']} m"], ["线宽", f"{t['lineWidth'] * 1000:.0f} mm，{'黑底白线' if t['invert'] else '白底黑线'}"], ["圈数", str(race["laps"])], ["地面摩擦系数", str(env["groundMu"])], ["模型", "理想模型" if env["ideal"] else "含误差模型"], ["随机种子", str(env["seed"])]]))
    for k, c in enumerate(rec["cars"]):
        cfg = car_cfg(rec, k)
        v = cfg["vehicle"]
        s.append((f"{cfg['name']}：结果", [["状态", STATUS.get(c["status"], c["status"])], *[list(q) for q in metric_rows(c["metrics"])], *([["各圈用时", "、".join(f"{q:.3f} s" for q in c["lapTimes"])]] if c["lapTimes"] else []), *([["分段计时", "、".join(f"{q:.2f}" for q in c["sectors"]) + " s"]] if c["sectors"] else [])]))
        s.append((f"{cfg['name']}：控制算法", [["算法", ALGO.get(cfg["algo"], cfg["algo"])], *[[PARAM.get(a, a), f"{b:g}"] for a, b in cfg["params"].items()]]))
        s.append((f"{cfg['name']}：小车参数", [["车型", v["name"]], *[[n, f"{v[key] * m:g} {u}"] for key, n, m, u in VCN], ["灰度阵列", f"{cfg['sensors']['gray']['count']} 路，间距 {cfg['sensors']['gray']['pitch'] * 1000:g} mm"]]))
    ev = [e for e in rec["events"] if e["kind"] in ("offtrack", "collision", "rescue", "dnf")]
    nm = {c["id"]: c["name"] for c in rec["config"]["cars"]}
    s.append(("脱轨与碰撞位置", [["时间", "事件"]] + [[f"{e['t'] - race['countdown']:.2f} s", f"{nm.get(e['car'], '')} {e['msg']}" + (f"，位置 ({e['x']:.2f}, {e['y']:.2f}) m" if "x" in e else "")] for e in ev[:60]] if ev else [["记录", "本次运行没有脱轨或碰撞"]]))
    return s


def compare_table(rs: list[dict]) -> list[list[str]]:
    head = ["实验", "算法", "用时 s", "平均速度 m/s", "平均偏差 mm", "均方根 mm", "脱轨", "碰撞"]
    out = [head]
    for r in rs:
        for k, c in enumerate(r["cars"]):
            cfg, m = car_cfg(r, k), c["metrics"]
            out.append([f"{r['name'][:22]} {cfg['name']}", ALGO.get(cfg["algo"], cfg["algo"]), f"{m['time']:.2f}" + ("" if c["status"] == "finished" else "（未完成）"), f"{m['avgSpeed']:.3f}", f"{m['mae'] * 1000:.1f}", f"{m['rmse'] * 1000:.1f}", str(m["offTrack"]), str(m["collisions"])])
    return out


def to_pdf(rec, others) -> bytes:
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.lib.utils import ImageReader
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.cidfonts import UnicodeCIDFont
    from reportlab.pdfbase.ttfonts import TTFont
    from reportlab.platypus import Image, KeepTogether, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
    from xml.sax.saxutils import escape
    p, i = cjk_font()
    f = "CJK"
    try:
        pdfmetrics.registerFont(TTFont(f, p, subfontIndex=i))
    except Exception:  # noqa: BLE001  字体缺失或格式不支持时改用阅读器内置中文字体
        f = "STSong-Light"
        pdfmetrics.registerFont(UnicodeCIDFont(f))
    H1 = ParagraphStyle("h1", fontName=f, fontSize=18, leading=26)
    H2 = ParagraphStyle("h2", fontName=f, fontSize=12, leading=18, spaceBefore=8, spaceAfter=4, textColor=colors.HexColor("#17324f"))
    N = ParagraphStyle("n", fontName=f, fontSize=9, leading=13, wordWrap="CJK")
    b = io.BytesIO()
    doc = SimpleDocTemplate(b, pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm, topMargin=16 * mm, bottomMargin=16 * mm, title=rec["name"], author="RoboTrack")
    W = A4[0] - 36 * mm
    cell = lambda q: Paragraph(escape(str(q)), N)
    line = colors.HexColor("#d5dade")

    def tb(data, widths, head=False):
        t = Table([[cell(q) for q in r] for r in data], colWidths=widths)
        t.setStyle(TableStyle([("LINEBELOW", (0, 0), (-1, -1), 0.4, line), ("VALIGN", (0, 0), (-1, -1), "TOP"), ("TOPPADDING", (0, 0), (-1, -1), 2), ("BOTTOMPADDING", (0, 0), (-1, -1), 3)] + ([("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#eef2f5"))] if head else [])))
        return t

    el = [Paragraph("智能小车仿真实验报告", H1), Paragraph(escape(f"{rec['name']}　实验编号 {rec.get('id', '-')}　{rec.get('created', '')}"), N), Spacer(1, 6)]
    if others:
        el += [Paragraph("实验对比", H2), tb(compare_table([rec, *others]), [W * q for q in (0.26, 0.19, 0.11, 0.11, 0.1, 0.1, 0.065, 0.065)], True)]
    for t, d in sections(rec, others):
        el.append(KeepTogether([Paragraph(escape(t), H2), tb(d, [W * 0.28, W * 0.72])]))
    el.append(Paragraph("曲线", H2))
    for png in figures(rec, others, 170).values():
        iw, ih = ImageReader(io.BytesIO(png)).getSize()
        k = min(W / iw, 200 * mm / ih)
        el += [Image(io.BytesIO(png), iw * k, ih * k), Spacer(1, 4)]
    doc.build(el)
    return b.getvalue()


def to_docx(rec, others) -> bytes:
    from docx import Document
    from docx.oxml.ns import qn
    from docx.shared import Cm, Pt
    d = Document()
    for n in ("Normal", "Heading 1", "Heading 2", "Title"):
        st = d.styles[n]
        st.font.name = "Microsoft YaHei"
        st.element.get_or_add_rPr().get_or_add_rFonts().set(qn("w:eastAsia"), "微软雅黑")
    d.styles["Normal"].font.size = Pt(10)
    for s in d.sections:
        s.left_margin = s.right_margin = Cm(2)
        s.top_margin = s.bottom_margin = Cm(1.8)
    d.add_heading("智能小车仿真实验报告", 0)
    d.add_paragraph(f"{rec['name']}　实验编号 {rec.get('id', '-')}　{rec.get('created', '')}")

    def tb(data):
        t = d.add_table(len(data), len(data[0]), style="Light Grid Accent 1")
        for i, r in enumerate(data):
            for j, q in enumerate(r):
                t.cell(i, j).text = str(q)
    if others:
        d.add_heading("实验对比", 1)
        tb(compare_table([rec, *others]))
    for t, data in sections(rec, others):
        d.add_heading(t, 1)
        tb(data)
    d.add_heading("曲线", 1)
    for n, png in figures(rec, others, 170).items():
        d.add_picture(io.BytesIO(png), width=Cm(16.5))
        d.add_paragraph(n)
    b = io.BytesIO()
    d.save(b)
    return b.getvalue()


def to_xlsx(rec, others) -> bytes:
    from openpyxl import Workbook
    from openpyxl.chart import LineChart, Reference, ScatterChart, Series
    from openpyxl.styles import Font
    from openpyxl.utils import get_column_letter
    wb = Workbook()
    ws = wb.active
    ws.title = "摘要"
    ws.column_dimensions["A"].width = 24
    ws.column_dimensions["B"].width = 46
    ws.append(["实验", rec["name"]])
    ws.append(["时间", rec.get("created", "")])
    for t, d in sections(rec, others):
        ws.append([])
        ws.append([t])
        ws.cell(ws.max_row, 1).font = Font(bold=True)
        for r in d:
            ws.append(r)
    if others:
        c = wb.create_sheet("实验对比")
        for r in compare_table([rec, *others]):
            c.append(r)
        for j in range(1, 9):
            c.column_dimensions[get_column_letter(j)].width = 20
    for k in range(len(rec["cars"])):
        a, f = rows(rec, k)
        s = wb.create_sheet(f"数据{k + 1}_{car_cfg(rec, k)['name']}"[:31].replace("/", "_").replace(":", "_").replace("*", "_").replace("?", "_").replace("[", "(").replace("]", ")").replace("\\", "_"))
        s.append([CN.get(q, q) for q in f])
        for r in a.tolist():
            s.append(r)
        s.freeze_panes = "B2"
        n = len(a) + 1
        for title, cols, pos in (("速度", ("v", "vTarget"), "B4"), ("赛道偏差 m", ("dev",), "B22")):
            ch = ScatterChart()
            ch.title, ch.style, ch.height, ch.width = title, 13, 8, 18
            for q in cols:
                j = f.index(q) + 1
                se = Series(Reference(s, min_col=j, min_row=1, max_row=n), Reference(s, min_col=1, min_row=2, max_row=n), title_from_data=True)
                se.marker.symbol = "none"
                se.smooth = False
                ch.series.append(se)
            w = wb["摘要"]
            w.add_chart(ch, f"{'D' if k == 0 else 'P'}{pos[1:]}") if k < 2 else None
    _ = LineChart
    b = io.BytesIO()
    wb.save(b)
    return b.getvalue()


def one_csv(rec, k) -> bytes:
    a, f = rows(rec, k)
    s = io.StringIO()
    w = csv.writer(s)
    w.writerow([CN.get(q, q) for q in f])
    w.writerows(a.tolist())
    return ("\ufeff" + s.getvalue()).encode("utf-8")


def _zip(files: dict[str, bytes]) -> bytes:
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w", zipfile.ZIP_DEFLATED) as z:
        for n, d in files.items():
            z.writestr(n, d)
    return b.getvalue()


def export(rec: dict, fmt: str, others: list[dict]) -> tuple[str, str, bytes]:
    n = f"实验{rec.get('id', '')}_{rec['config']['track']['name']}"
    if fmt == "pdf":
        return n + ".pdf", "application/pdf", to_pdf(rec, others)
    if fmt == "docx":
        return n + ".docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", to_docx(rec, others)
    if fmt == "xlsx":
        return n + ".xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", to_xlsx(rec, others)
    if fmt == "csv":
        if len(rec["cars"]) == 1:
            return n + ".csv", "text/csv", one_csv(rec, 0)
        return n + "_csv.zip", "application/zip", _zip({f"{k + 1}_{car_cfg(rec, k)['name'].replace('/', '_')}.csv": one_csv(rec, k) for k in range(len(rec["cars"]))})
    if fmt == "png":
        return n + "_曲线.zip", "application/zip", _zip({k + ".png": v for k, v in figures(rec, others, 300).items()})
    if fmt == "json":
        return n + "_配置.json", "application/json", json.dumps(rec["config"], ensure_ascii=False, indent=2).encode()
    raise KeyError(fmt)
