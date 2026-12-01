import { createStrategy, DEFAULT_PARAMS } from './strategy.ts';
import { runBot } from './vendor/makefun-bot.ts';

const strategy = createStrategy(DEFAULT_PARAMS);

await runBot({
  onBatch: (state, batch) => strategy.onBatch(state, batch),
});
