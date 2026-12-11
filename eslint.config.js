import neostandard from 'neostandard'

export default [
  ...neostandard({
    ignores: ['node_modules/**', 'coverage/**']
  }),
  {
    // the locked test suite aligns trailing comments with extra spaces
    files: ['test/**/*.js'],
    rules: {
      '@stylistic/no-multi-spaces': ['error', { ignoreEOLComments: true }]
    }
  }
]
