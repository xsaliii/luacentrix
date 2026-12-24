# Sixly-Bench Results

Benchmark directory: `C:\Users\jilav\Downloads\sixly-bench`

| Benchmark | Mode | Generation Time | Execution Time | Ratio vs Native | Output Size | Status / Match |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `donut.lua` | `native` | - | 103.5ms | 1.00x | 2,291 B | Host runtime error (`attempt to call a nil value` at line 95) |
| `donut.lua` | `medium` | 125.3ms | 121.9ms | 1.18x | 43,565 B | Obfuscated & executed (`attempt to call a nil value`) |
| `donut.lua` | `max` | 132.9ms | 171.9ms | 1.66x | 45,071 B | Obfuscated & executed (`attempt to call a nil value`) |
| `prometheus-benchmark.lua` | `native` | - | 252.2ms | 1.00x | 2,678 B | `ok=true` |
| `prometheus-benchmark.lua` | `medium` | 128.3ms | 1990.4ms | 7.89x | 66,262 B | `ok=true`, `stdoutMatch=true` |
| `prometheus-benchmark.lua` | `max` | 134.9ms | 2471.8ms | 9.80x | 67,428 B | `ok=true`, `stdoutMatch=true` |
| `sixly-benchmark.lua` | `native` | - | 3.8ms | 1.00x | 14,585 B | Host runtime error (`attempt to index nil with 'GetService'`) |
| `sixly-benchmark.lua` | `medium` | 238.9ms | 16.4ms | 4.31x | 91,670 B | Obfuscated & executed (`stdoutMatch=true`) |
| `sixly-benchmark.lua` | `max` | 227.5ms | 13.8ms | 3.62x | 94,255 B | Obfuscated & executed (`stdoutMatch=true`) |
