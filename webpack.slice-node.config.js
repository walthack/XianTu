// 8095 切片 · 服务端数据源打包：src/slice/backend/source.ts → dist-slice/private/source.cjs
// 只给切片服务进程用（Node 20+，CommonJS 库）；不进浏览器，也不进主构建（主构建仍由 webpack.config.js 从 src/main.ts 出 dist/）。
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export default {
  mode: 'production',
  target: 'node20',
  devtool: false,
  entry: path.resolve(__dirname, 'src/slice/backend/source.ts'),
  output: {
    path: path.resolve(__dirname, 'dist-slice/private'),
    filename: 'source.cjs',
    library: { type: 'commonjs2' },
    chunkFormat: 'commonjs',
  },
  resolve: {
    extensions: ['.ts', '.js', '.json'],
    alias: { '@': path.resolve(__dirname, 'src/') },
  },
  module: {
    rules: [
      { test: /\.ts$/, loader: 'ts-loader', options: { transpileOnly: true }, exclude: /node_modules/ },
    ],
  },
  optimization: { minimize: false, concatenateModules: false, splitChunks: false, runtimeChunk: false }, // 不合并模块：模块清单要能逐个核对
  performance: { hints: false },
}
