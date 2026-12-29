# LagBounds

**Did a 10-second delay really become 15 seconds, or did the logger just sample late?** Load a step trace and find every constant delay that fits the observed output, even when timestamps are irregular.

[Try the synthetic step](https://4onv.github.io/lagbounds/) · [Download one offline HTML file](https://github.com/4onv/lagbounds/releases/latest/download/index.html) · [Get the CLI and examples](https://github.com/4onv/lagbounds/releases/latest)

![A 10 second test misses the sample at 15 seconds. Compatible delays are greater than 12 and at most 15 seconds.](preview.png)

## Read a trace

1. Open the [synthetic step](demo.csv). Input rises at 3 s. Output is still low at 15 s and first appears high at 18 s. The transition therefore falls in **(15, 18] s**. Subtracting the input step time gives **(12, 15] s** for the delay.
2. Test 10 s. The predicted output rises at 13 s and conflicts with the observation at 15 s. Choose **Misses only** to inspect its line. Select the interval button to test 15 s. That value fits, as does 13 s.
3. Under **Open or edit CSV**, change `15,1,0` to `15,1,1`. Rebuild. The range moves to **(9, 12] s**. A delay of 10 s now fits even though the first high reading comes 12 seconds after the input step.
4. Try [synthetic pulses](pulses.csv) with a 20 s maximum and zero tolerance. Two intervals survive, **(6, 9]** and **(15, 17]**. Either input pulse could explain the two high readings.

If every delay misses at least one observation, LagBounds reports the fewest misses and all the intervals tied for that count. A closest interval can still be inconsistent. Each scored row has one vote, independent of its time span or error magnitude.

## Use your own data

Open the release HTML locally or keep `index.html` and `lag.js` together in a checkout. The app runs in the browser without uploading your log. Reports contain the readings. Keep them private when necessary.

Use UTF-8 CSV with this exact header. This short example is synthetic.

```csv
time_s,input,observed
0,0,0
1.2,1,
2,1,0
4.75,1,1
```

- Include every input step and output observation on one increasing clock in seconds. At an output-only timestamp repeat the current input value. Keep a blank last field if no output was recorded.
- Use nonnegative times and signed input/output values in the same units. Input is mandatory. At least one observation is required. Use plain decimal numbers with a leading digit, up to six fractional digits and absolute value at most 100,000,000. No quotes, spaces, exponent notation or duplicate timestamps.
- Limit each trace to 500 data rows and 64 KiB. Blank lines after the header are ignored. Line numbers include those blanks.
- The search covers zero through **Max delay**, inclusive. **Signal tolerance** is an absolute output error, in signal units. It does not adjust timestamps. Each import keeps the last applied settings.

## CLI

Node.js 22 or 24, no packages. Run from the checkout.

```sh
node lag.js demo.csv > report.json
node lag.js demo.csv --delay=10 --max=20 --tolerance=0 --csv > predictions.csv
node lag.js demo.csv --delay=15 --check
node --test
```

JSON includes the tested trace, all constant-miss-count bands, the compatible subset and the closest subset. Every band includes its right endpoint. The left endpoint is included only when `includeFrom` is true. A singleton at zero is possible. In CSV, `input_line` identifies the most recent input at or before the delayed time. When `prehistory` is true, the first input supplied that value. Blank `match` means unobserved.

By default a completed analysis exits 0. Add `--check` for exit 1 if the **tested delay** misses any observation. Invalid input or usage exits 2. Defaults are delay 10 s, maximum 20 s and tolerance zero.

## When the input before the log is unknown

Choose **Unknown · common coverage only** in the browser or run `node lag.js demo.csv --history=common --max=12 --delay=10`. This example scores seven readings starting at 12 s. Every delay in the search uses exactly the same observed rows, including the one at the cutoff. Earlier input steps still affect later predictions.

The cutoff is first timestamp plus maximum delay. Changing the maximum changes coverage. Compare miss counts only across the same coverage. The program rejects a search with no eligible readings. Excluded observations appear as hollow circles, never as matches. The common-mode CSV adds an `excluded` column. If the tested delay refers to unknown history, its prediction and source line stay blank. A row within logged history may have a prediction but remain unscored for fair comparison.

JSON includes `history`, `coverageStart`, the count `excluded` and each row's exclusion flag. The default `--history=hold` preserves the original behavior and CSV columns.

## Assumptions

For delay d the prediction at time t is u(t − d). Input is right-continuous and held between changes, with the initial level extended backward. Record a baseline before the first step. If prehistory is unknown, use common coverage as described above. The input and output clocks must be aligned.

Each observation can change its match status only when d crosses its timestamp minus an input change time. The solver sorts these boundaries and updates the total miss count immediately **after** each boundary. It compares integer millionths to preserve decimal endpoints. It does not search a grid. Chart labels are rounded and very narrow bands can occupy a single pixel. Use the interval text or JSON for exact endpoints.

This checks a pure transport delay with gain one. Sensor lag, filtering, variable delay, unlogged changes, timestamp uncertainty and unknown gain can invalidate the model. A compatible range is conditional on the assumptions and search limit. It is not a statistical confidence interval. No plant validation, controller tuning or operational guidance.

[Research and independent checks](docs/research-2026-12-28.md) · [MIT license](LICENSE)
