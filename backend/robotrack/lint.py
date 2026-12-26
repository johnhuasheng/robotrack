"""代码静态检查，返回 Monaco 标记"""
import ast

from .runner import ALLOWED


def lint(code: str) -> list[dict]:
    try:
        tree = ast.parse(code)
    except SyntaxError as e:
        return [dict(line=e.lineno or 1, col=e.offset or 1, end=(e.end_offset or (e.offset or 1) + 1), severity="error", message=f"语法错误：{e.msg}")]
    out = []
    add = lambda n, m, s="error": out.append(dict(line=n.lineno, col=n.col_offset + 1, end=(n.end_col_offset or n.col_offset + 1) + 1 if n.end_lineno == n.lineno else n.col_offset + 80, severity=s, message=m))
    fn = [n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == "control"]
    if not fn:
        out.append(dict(line=1, col=1, end=2, severity="error", message="没有找到 control(sensor, dt) 函数"))
    else:
        if len(fn[-1].args.args) != 2:
            add(fn[-1], "control 函数需要两个参数：sensor 和 dt")
        if not any(isinstance(n, ast.Return) and n.value is not None for n in ast.walk(fn[-1])):
            add(fn[-1], "control 函数没有返回左右轮速度")
    for n in ast.walk(tree):
        if isinstance(n, ast.Import):
            for a in n.names:
                if a.name.split(".")[0] not in ALLOWED:
                    add(n, f"不允许导入模块 {a.name}")
        elif isinstance(n, ast.ImportFrom) and (n.module or "").split(".")[0] not in ALLOWED:
            add(n, f"不允许导入模块 {n.module}")
        elif isinstance(n, ast.While) and isinstance(n.test, ast.Constant) and n.test.value and not any(isinstance(q, (ast.Break, ast.Return, ast.Raise)) for q in ast.walk(n)):
            add(n, "这个循环不会结束，运行时会触发超时", "warning")
        elif isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id in ("open", "exec", "eval", "input", "compile"):
            add(n, f"隔离环境中不能使用 {n.func.id}")
    return out
