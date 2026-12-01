import { createStrategy, DEFAULT_PARAMS } from './strategy.ts';
import { runBot } from './vendor/makefun-bot.ts';

runBot({
  onHello: () => createStrategy(DEFAULT_PARAMS),
});
