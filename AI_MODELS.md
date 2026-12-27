# Models, measurement and limitations

## Forecasts

Closed Binance candles supply price, return, trend, momentum, range, activity and market features. The worker fits a regularized logistic direction model, blends with empirical regime rates using a calibration split and estimates returns with Ridge regression. Bands use residuals. Feature calculation and entry decisions are separate. LSTM, paid LLMs and simulated analyst agents are not production models.

Training uses the USDT reference cross-section. USDC and EUR each need separate holdout metrics against their own histories. See research.py for 5m, 15m, 30m, 1h, 4h, 24h, 3d, 5d, 7d and 30d horizons. No interpolated horizon. The personal policy uses one day, with adverse evidence from qualified 3d/5d forecasts able to veto an entry.

Model qualification requires at least 250 labelled observations, direction accuracy above 52%, Brier below the lower of 0.25 or the baseline by more than 0.001 and calibration error below 0.06. A daily qualification also needs five or more simulated trades and positive net at double costs. Calibration is a sample property. It does not guarantee future odds or profitability. All probability displays should be read as research estimates for an eligible model and quote.

The worker writes forecasts by symbol, horizon and anchor, then appends actual outcomes after expiry. Earlier forecasts retain their version. Challenger checks reject overlapping promotion windows. Recent scored outcomes and deterioration by symbol can disable decisions. Version rollback is documented in [deployment](DEPLOYMENT.md). No training uses private funds, messages or cost basis. The assistant selects answers using local rules, not a generative model.

## Historical check

[Reproducible output](backend/scripts/spot_results.json) uses six fixed USDT pairs and three forward splits. At 24h there were 2,190 overlapping labels, 1,186 correct directions, Brier 0.2721 versus baseline 0.2537 and ECE 0.1525. The final split was materially weaker. The costed strategy took zero trades across 16 daily opportunities. Profit factor, win rate and trading returns cannot establish a profitable strategy from this. These are historical USDT observations, not proof for Italian accounts.

Selection of currently active markets introduces survivorship risk. Labels for neighbouring candles overlap. The replay has no historical full order book, archive of every listed and delisted asset, or point-in-time expert database. It cannot fairly measure the full personal policy or treat every observation as independent. There is no measured expert reliability or same-horizon consensus on the three current references. They have no numerical vote. A count of articles never substitutes for track record.

## Optional local headline classifier

[FinBERT by ProsusAI](https://huggingface.co/ProsusAI/finbert) · [quantized ONNX conversion by Xenova](https://huggingface.co/Xenova/finbert) · upstream weights [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/). Use only for permitted personal, non-commercial research. No weights are committed or distributed. Review the upstream terms before downloading.

From the project root after base installation, run only if you choose this option.

~~~sh
python -m pip install -r backend/requirements-tone.txt
python -m backend.scripts.news_tone --download
~~~

First use downloads about 111 MB to your user cache and verifies both artifacts against fixed digests. Subsequent refreshes can omit --download. The script processes English public feed titles locally with no execution of publisher text. It saves only report identifiers, timestamps and positive/negative/neutral labels in ignored data/tone.json. The loopback server attaches a label to a public report only on exact URL and publication time match, for at most 24 hours since inference. It neither scores investment quality nor overrides the decision. There is no crypto-specific validation of tone. No model is downloaded by the Pages build.
