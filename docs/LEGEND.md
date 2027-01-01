# Lucid Atlas & Rules Legend (A9)

| Resident / Story Term | Formal Atlas / System Field | Meaning |
|---|---|---|
| Memory / Street | `worlds[i]` (`id`, `place`) | One candidate world identified by uppercase `A`–`Z` and nonempty `place`. |
| Beat | `t = 1..H` (`H = weights.length`) | Discrete decision round (`H` is 2 or 3). |
| Beat Value | `weights[t-1]` | Integer 1–9 earned when beat `t` lands on `+`. |
| Iris's Light / Shade | `iris` (`"0"` shade, `"1"` light) | Binary string of length `H`; at beat `t`, Iris sees `iris.slice(0, t)`. |
| Echo's Sound / Quiet | `echo` (`"0"` quiet, `"1"` sound) | Binary string of length `H`; at beat `t`, Echo sees `echo.slice(0, t)`. |
| Hold / Release | `0` (hold) / `1` (release) | Simultaneous binary choice per guide per beat. |
| Tile | `tiles[t-1][2*i + e]` | Character at index `2*iris + echo` (`00, 01, 10, 11`): `+` earns weight & clears miss; `-` earns 0; `X` fractures; two consecutive `-` fracture. |
| Underwater / Clear Line | `link` (`"clear"` or `"lost"`) | Whether the single message sent at `sendAfter` arrives (`0`/`1`) or is lost (`?`). |
| Whisper / Channel | `channel` (`silent`, `iris`, `echo`) | Which guide's choice at beat `sendAfter` is forwarded to the partner before beat `sendAfter + 1`. |
