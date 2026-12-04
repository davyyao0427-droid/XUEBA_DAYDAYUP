// Test loader: lets Node (>= 22.18, built-in type stripping) run Cocos-style
// TypeScript whose relative imports omit the extension (`import { X } from './Foo'`).
// Usage: node --import ./tests/_loader.mjs --test tests/*.test.ts   (or: npm test)
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      const relative = specifier.startsWith('./') || specifier.startsWith('../');
      if (relative && !/\.[cm]?[jt]s$/.test(specifier)) {
        try {
          return nextResolve(`${specifier}.ts`, context);
        } catch {
          return nextResolve(`${specifier}/index.ts`, context);
        }
      }
      if (specifier === 'cc' || specifier.startsWith('cc/')) {
        throw new Error(`core 代码不能 import '${specifier}'（tests 只测无引擎依赖的模块）`);
      }
      throw err;
    }
  },
});
