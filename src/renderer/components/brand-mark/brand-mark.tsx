import { ThemeIcon } from '@mantine/core'

/**
 * 应用标识：QuickFetch 的 Q。
 *
 * 圆环 + 右下角的圆点尾巴，矢量内联，颜色自动跟随父级 currentColor。
 * 与 build/icon.ico、favicon.svg 是同一个符号，改动时三处一起改。
 */
interface BrandMarkProps {
  size?: number
}

export const BrandMark = ({ size = 28 }: BrandMarkProps) => {
  const iconSize = Math.round(size * 0.68)
  return (
    <ThemeIcon size={size} radius="sm" variant="filled" aria-hidden="true">
      {/* viewBox 收到符号自身的包围盒，保证 Q 在方块里占 72%，和 exe 图标一致 */}
      <svg
        width={iconSize}
        height={iconSize}
        viewBox="38 38 180 180"
        fill="currentColor"
      >
        <path
          fillRule="evenodd"
          d="M126 38A88 88 0 1 1 125.9 38ZM126 78A48 48 0 1 0 126.1 78Z"
        />
        <circle cx="186" cy="186" r="32" />
      </svg>
    </ThemeIcon>
  )
}
