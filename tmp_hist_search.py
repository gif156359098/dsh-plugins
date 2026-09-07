
import os, re, glob
import zstandard as zstd
root = os.path.expanduser("~/.dsh/sessions")
dctx = zstd.ZstdDecompressor()
hits = []
pat = re.compile(r"HIST-?\d+")
for path in glob.glob(os.path.join(root, "**", "session.jsonl.zstd"), recursive=True):
    try:
        with open(path, "rb") as f:
            data = dctx.decompress(f.read(), max_output_size=50*1024*1024)
        text = data.decode("utf-8", errors="replace")
    except Exception:
        continue
    for m in pat.finditer(text):
        s = max(0, m.start()-300); e = min(len(text), m.end()+300)
        hits.append((path, text[s:e]))
print("total matches:", len(hits))
for p, ctx in hits[:20]:
    print("====", p)
    print(ctx.replace("\n", " | ")[:600])
    print()
