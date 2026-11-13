"""Reads and writes the s-expressions KiCad files are made of.

A list is a Python list. An unquoted token (a keyword or a number) is a `Sym`; a quoted
string is a plain `str`. That keeps the distinction KiCad's parser relies on.
"""

from collections.abc import Iterator
from typing import Union

Expr = Union["Sym", str, list["Expr"]]


class Sym(str):
    """An unquoted token, such as `pin`, `yes` or `1.27`."""

    __slots__ = ()


def real(expr: Expr) -> float:
    """A numeric token's value."""
    if isinstance(expr, list):
        raise TypeError("expected a number, not a list")
    return float(expr)


def num(value: float) -> Sym:
    """A number as KiCad writes it: no exponent, no trailing zeros."""
    text = f"{value:.6f}".rstrip("0").rstrip(".")
    return Sym("0" if text in ("-0", "") else text)


def _tokens(text: str) -> Iterator[str | tuple[str]]:
    i, n = 0, len(text)
    while i < n:
        c = text[i]
        if c.isspace():
            i += 1
        elif c in "()":
            yield c
            i += 1
        elif c == '"':
            out, i = [], i + 1
            while text[i] != '"':
                if text[i] == "\\":
                    i += 1
                    out.append({"n": "\n", "t": "\t"}.get(text[i], text[i]))
                else:
                    out.append(text[i])
                i += 1
            yield ("".join(out),)
            i += 1
        else:
            start = i
            while i < n and not text[i].isspace() and text[i] not in '()"':
                i += 1
            yield text[start:i]


def parse(text: str) -> list[Expr]:
    """The first top-level expression in `text`."""
    stack: list[list[Expr]] = []
    for token in _tokens(text):
        if token == "(":  # noqa: S105  # a parenthesis, not a secret
            stack.append([])
        elif token == ")":  # noqa: S105
            done = stack.pop()
            if not stack:
                return done
            stack[-1].append(done)
        elif isinstance(token, tuple):
            stack[-1].append(token[0])
        else:
            stack[-1].append(Sym(token))
    raise ValueError("unbalanced s-expression")


def _quote(value: str) -> str:
    escaped = value.replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n")
    return f'"{escaped}"'


def dump(expr: Expr, depth: int = 0) -> str:
    """KiCad-style text: short lists on one line, others with one child per line."""
    if isinstance(expr, Sym):
        return str(expr)
    if isinstance(expr, str):
        return _quote(expr)
    inline = all(not isinstance(e, list) for e in expr)
    if inline:
        return "(" + " ".join(dump(e) for e in expr) + ")"
    pad = "\t" * (depth + 1)
    split = next(i for i, e in enumerate(expr) if isinstance(e, list))
    lead = " ".join(dump(e) for e in expr[:split])
    rest = [dump(e, depth + 1) for e in expr[split:]]
    return "(" + lead + "".join(f"\n{pad}{r}" for r in rest) + "\n" + "\t" * depth + ")"


def head(expr: Expr) -> str | None:
    return str(expr[0]) if isinstance(expr, list) and expr and isinstance(expr[0], Sym) else None


def children(expr: list[Expr], name: str) -> list[list[Expr]]:
    return [e for e in expr if isinstance(e, list) and head(e) == name]


def child(expr: list[Expr], name: str) -> list[Expr] | None:
    found = children(expr, name)
    return found[0] if found else None
