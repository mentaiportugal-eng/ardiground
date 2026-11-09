"""Mark interface text in component templates for translation (one-off migration helper).

Wraps literal text, display attributes and display string literals with the `t` pipe, switches
`| date` to `| localDate`, and adds the pipes to each component's imports. Prints every key found.
Usage: python wrap_i18n.py <src/app> <keys.json>
"""
import json
import os
import re
import sys

SKIP_FILES = {'i18n.ts', 'part-art.ts', 'seven-segment.ts', 'schema.d.ts'}
SKIP_ELEMENTS = {'style', 'svg', 'script', 'code', 'pre', 'textarea'}
STATIC_ATTRS = {'aria-label': '[attr.aria-label]', 'title': '[title]', 'placeholder': '[placeholder]', 'alt': '[alt]'}
BOUND_ATTRS = {'[attr.aria-label]', '[attr.title]', '[title]', '[placeholder]', '[attr.placeholder]', '[alt]', '[attr.alt]'}
ENTITY = re.compile(r'&[#\w]+;')
# In TS source an Angular escaped quote is written \\' (two backslashes), so that comes first.
LITERAL = re.compile(r"'(?:\\\\'|[^'\\]|\\.)*'|\"(?:[^\"\\]|\\.)*\"")

keys = {}
current_file = ''


def note(key):
    keys.setdefault(key, set()).add(current_file)


def displayable(text):
    return bool(re.search(r'[A-Za-z]', text)) and not text.startswith(('/', 'http', '#', '.', 'var(')) and (' ' in text.strip() or text.strip()[:1].isupper())


def quote(text):
    """A single-quoted Angular string inside a TS template literal."""
    return "'" + text.replace('\\', '\\\\').replace("'", "\\\\'") + "'"


def wrap_literals(expr):
    """Wraps display literals in an expression. Returns the new expression and whether it changed.

    Literals that are arguments, compared values or object keys are data, not text, and stay.
    """
    changed = False
    out = []
    last = 0
    for m in LITERAL.finditer(expr):
        raw = m.group(0)
        body = raw[1:-1].replace("\\'", "'").replace("\'", "'")
        before = expr[:m.start()].rstrip()
        after = expr[m.end():].lstrip()
        is_arg = before.endswith(('(', ',', '['))
        is_compare = before.endswith(('==', '!=')) or after.startswith(('==', '!='))
        is_key = after.startswith(':') and before.endswith(('{', ','))
        out.append(expr[last:m.start()])
        if displayable(body) and not (is_arg or is_compare or is_key):
            note(body.strip())
            out.append('(' + raw + ' | t)')
            changed = True
        else:
            out.append(raw)
        last = m.end()
    out.append(expr[last:])
    return ''.join(out), changed


def has_pipe(expr):
    return re.search(r'(?<!\|)\|(?!\|)', re.sub(LITERAL, "''", expr)) is not None


def transform_interp(expr):
    inner = expr.strip()
    if not inner:
        return expr
    if has_pipe(inner):
        inner = re.sub(r'\|\s*date\s*:', '| localDate:', inner)
        inner = re.sub(r'\|\s*date\b', '| localDate', inner)
        return ' ' + inner + ' '
    if LITERAL.fullmatch(inner):
        body = inner[1:-1]
        if re.search(r'[A-Za-z]', body):
            note(body)
            return ' ' + quote(body) + ' | t '
        return expr
    wrapped, changed = wrap_literals(inner)
    if changed:
        return ' ' + wrapped + ' '
    return ' ' + inner + ' | t '


def wrap_text(run):
    core = re.sub(r'\s+', ' ', run.strip())
    if not re.search(r'[A-Za-z]', core):
        return run
    lead = run[:len(run) - len(run.lstrip())]
    trail = run[len(run.rstrip()):]
    pieces = []
    for i, part in enumerate(ENTITY.split(core)):
        entities = ENTITY.findall(core)
        if part.strip() and re.search(r'[A-Za-z]', part):
            pl = part[:len(part) - len(part.lstrip())]
            pt = part[len(part.rstrip()):]
            note(part.strip())
            pieces.append(pl + '{{ ' + quote(part.strip()) + ' | t }}' + pt)
        else:
            pieces.append(part)
        if i < len(entities):
            pieces.append(entities[i])
    return lead + ''.join(pieces) + trail


def balanced(text, pos):
    """Index after the parenthesised group starting at pos."""
    depth = 0
    quote_char = None
    i = pos
    while i < len(text):
        c = text[i]
        if quote_char:
            if c == '\\':
                i += 1
            elif c == quote_char:
                quote_char = None
        elif c in '\'"':
            quote_char = c
        elif c == '(':
            depth += 1
        elif c == ')':
            depth -= 1
            if depth == 0:
                return i + 1
        i += 1
    raise ValueError('unbalanced')


CONTROL = re.compile(r'@(else\s+if|if|else|for|switch|case|default|empty|defer|loading|placeholder|error|let)\b')


def transform_text(text):
    out = []
    pos = 0
    literal_start = 0

    def flush(end):
        if end > literal_start:
            out.append(wrap_text(text[literal_start:end]))

    while pos < len(text):
        if text.startswith('{{', pos):
            flush(pos)
            end = text.index('}}', pos)
            out.append('{{' + transform_interp(text[pos + 2:end]) + '}}')
            pos = literal_start = end + 2
            continue
        m = CONTROL.match(text, pos)
        if m:
            flush(pos)
            j = m.end()
            if m.group(1) == 'let':
                j = text.index(';', j) + 1
            else:
                k = j
                while k < len(text) and text[k] in ' \t\r\n':
                    k += 1
                if k < len(text) and text[k] == '(':
                    j = balanced(text, k)
            out.append(text[pos:j])
            pos = literal_start = j
            continue
        if text[pos] in '{}':
            flush(pos)
            out.append(text[pos])
            pos = literal_start = pos + 1
            continue
        pos += 1
    flush(len(text))
    return ''.join(out)


ATTR = re.compile(r'(\s+)([^\s=/>]+)(\s*=\s*)("([^"]*)"|\'([^\']*)\')')


def transform_tag(tag):
    def repl(m):
        space, name, eq, _, dq, sq = m.groups()
        value = dq if dq is not None else sq
        if name in STATIC_ATTRS and '{{' not in value and re.search(r'[A-Za-z]', value):
            note(value)
            return f'{space}{STATIC_ATTRS[name]}="{quote(value)} | t"'
        if name in BOUND_ATTRS and dq is not None and not has_pipe(value):
            wrapped, changed = wrap_literals(value)
            if changed:
                return f'{space}{name}{eq}"{wrapped}"'
            return f'{space}{name}{eq}"({value}) | t"'
        return m.group(0)

    return ATTR.sub(repl, tag)


def tag_end(t, i):
    quote_char = None
    j = i + 1
    while j < len(t):
        c = t[j]
        if quote_char:
            if c == quote_char:
                quote_char = None
        elif c in '"\'':
            quote_char = c
        elif c == '>':
            return j + 1
        j += 1
    raise ValueError('unclosed tag')


def transform_template(t):
    out = []
    i = 0
    skipping = []
    while i < len(t):
        if t.startswith('<!--', i):
            j = t.index('-->', i) + 3
            out.append(t[i:j])
            i = j
            continue
        if t[i] == '<' and i + 1 < len(t) and (t[i + 1].isalpha() or t[i + 1] == '/'):
            j = tag_end(t, i)
            tag = t[i:j]
            name = re.match(r'</?([\w:-]+)', tag).group(1).lower()
            closing = tag.startswith('</')
            if name in SKIP_ELEMENTS:
                if closing:
                    if skipping:
                        skipping.pop()
                elif not tag.endswith('/>'):
                    skipping.append(name)
            if not closing and not skipping:
                tag = transform_tag(tag)
            elif not closing and name in SKIP_ELEMENTS and len(skipping) == 1:
                tag = transform_tag(tag)
            out.append(tag)
            i = j
            continue
        j = i
        while j < len(t) and not (t[j] == '<' and j + 1 < len(t) and (t[j + 1].isalpha() or t[j + 1] in '/!')):
            if t.startswith('{{', j):
                j = t.index('}}', j) + 2
                continue
            j += 1
        text = t[i:j]
        out.append(text if skipping else transform_text(text))
        i = j
    return ''.join(out)


def add_imports(source, names):
    rel = '../' * (current_file.count('/') - 1) + 'core/i18n'
    rel = rel if rel.startswith('.') else './' + rel
    used = [n for n in names if n not in source.split('template:')[0]]
    if used:
        last_import = list(re.finditer(r"^import .*?;\n", source, re.M | re.S))[-1]
        source = source[:last_import.end()] + f"import {{ {', '.join(sorted(used))} }} from '{rel}';\n" + source[last_import.end():]
    m = re.search(r'imports:\s*\[', source)
    if m:
        close = source.index(']', m.end())
        current = source[m.end():close]
        add = [n for n in names if not re.search(r'\b' + n + r'\b', current)]
        if add:
            joined = current.rstrip() + (', ' if current.strip() else '') + ', '.join(add)
            source = source[:m.end()] + joined + source[close:]
    else:
        source = re.sub(r"(  selector: '[^']+',\n)", lambda mm: mm.group(1) + f"  imports: [{', '.join(names)}],\n", source, count=1)
    return source


def drop_date_pipe(source):
    if '| date' in source:
        return source
    source = re.sub(r'(imports:\s*\[[^\]]*?)\bDatePipe,\s*', r'\1', source)
    source = re.sub(r'(imports:\s*\[[^\]]*?),\s*DatePipe\b', r'\1', source)
    if not re.search(r'\bDatePipe\b', source.split('@Component')[-1]):
        source = re.sub(r'import \{ DatePipe \} from \'@angular/common\';\n', '', source)
        source = re.sub(r'(import \{[^}]*?)\bDatePipe, ', r'\1', source)
        source = re.sub(r'(import \{[^}]*?), DatePipe\b', r'\1', source)
    return source


def main():
    global current_file
    root, out = sys.argv[1], sys.argv[2]
    changed_files = 0
    for directory, _, names in os.walk(root):
        for name in names:
            if not name.endswith('.ts') or name.endswith('.spec.ts') or name in SKIP_FILES:
                continue
            path = os.path.join(directory, name)
            current_file = os.path.relpath(path, root).replace('\\', '/')
            source = open(path, encoding='utf-8', newline='').read()
            m = re.search(r'template: `(.*?)`,\n', source, re.S)
            if not m:
                continue
            new = transform_template(m.group(1))
            if new == m.group(1):
                continue
            source = source[:m.start(1)] + new + source[m.end(1):]
            pipes = ['TranslatePipe'] + (['LocalDatePipe'] if '| localDate' in new else [])
            source = add_imports(source, pipes)
            source = drop_date_pipe(source)
            open(path, 'w', encoding='utf-8', newline='').write(source)
            changed_files += 1
    json.dump({k: sorted(v) for k, v in sorted(keys.items())}, open(out, 'w', encoding='utf-8'), indent=1, ensure_ascii=False)
    print('files', changed_files, 'keys', len(keys))


if __name__ == '__main__':
    main()
