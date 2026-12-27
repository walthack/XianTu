// 只打浏览器入口，公开文件清单由 scripts/slice/build.mjs 汇总。
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import webpack from 'webpack'

const root = path.dirname(fileURLToPath(import.meta.url))
export default {
  mode: 'production',
  target: 'web',
  devtool: false,
  entry: path.join(root, 'src/slice/main.js'),
  output: { path: path.join(root, 'dist-slice/public'), filename: 'slice.js' },
  module: {
    rules: [{ test: /\.ts$/, loader: 'ts-loader', options: { transpileOnly: true } }],
  },
  plugins: [
    new webpack.DefinePlugin({
      __VUE_OPTIONS_API__: false,
      __VUE_PROD_DEVTOOLS__: false,
      __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: false,
    }),
  ],
}
