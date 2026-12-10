/**
 * Stylelint 配置：适配 Mantine v9 + PostCSS (`postcss-preset-mantine`) + CSS Modules。
 *
 * 原则：优先使用 Mantine Style Props 与主题令牌（--mantine-*），CSS Modules 只留
 * Style Props 表达不了的局部样式与伪状态。
 */
export default {
  extends: ['stylelint-config-standard'],

  ignoreFiles: ['out/**', 'dist/**', 'node_modules/**', '**/*.min.css'],

  rules: {
    // Mantine / CSS Modules 命名不强制 kebab-case BEM
    'selector-class-pattern': null,
    'custom-property-pattern': null,
    'keyframes-name-pattern': null,

    // 允许 postcss-preset-mantine 的 @mixin 等语法
    'at-rule-no-unknown': [
      true,
      {
        ignoreAtRules: ['mixin', 'add-mixin', 'if', 'else'],
      },
    ],
    // 允许 CSS Modules 的 :global / :local
    'selector-pseudo-class-no-unknown': [
      true,
      {
        ignorePseudoClasses: ['global', 'local'],
      },
    ],

    // 减少与本项目无关的排版噪音
    'declaration-empty-line-before': null,
    'rule-empty-line-before': null,
    'comment-empty-line-before': null,
    'at-rule-empty-line-before': null,
    'custom-property-empty-line-before': null,
    'no-descending-specificity': null,
    'no-duplicate-selectors': null,
    'import-notation': null,
    'value-keyword-case': null,
    'media-feature-range-notation': null,

    // 字号优先走 Mantine 组件 props / fz，CSS 中仅放行 --mantine-font-size-* 令牌
    'declaration-property-value-disallowed-list': {
      'font-size': ['/^(?!(?:var\\(--mantine-font-size-|inherit$))/'],
    },
  },
}
