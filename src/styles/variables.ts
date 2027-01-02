export const variables = {
  breakpoint: 960,
  headerHeight: 64,
  paddingLg: 24,
  paddingMd: 20,
  widthLg: 1480,
  widthMd: 1280,
  navControl: {
    height: 40,
    radius: 2.4,
    fontSize: 0.875,
  },
  ui: {
    card: {
      radius: 12,
      radiusLg: 16,
      borderWidth: 1,
      padding: 16,
      paddingLg: 20,
      shadow: "0 12px 34px rgba(47, 30, 105, 0.06)",
      shadowHover: "0 18px 46px rgba(47, 30, 105, 0.09)",
      /**
       * 랜딩 표면·포컬 패널·다이얼로그 전용 확산 그림자 (FileFairy --elev-2).
       * 카드 목록의 elev-1보다 깊고 넓게 면을 띄운다.
       */
      shadowFloating: "0 24px 70px rgba(47, 30, 105, 0.11)",
      shadowFloatingDark: "0 28px 56px rgba(24, 19, 42, 0.42)",
    },
    button: {
      radius: 2.4,
      radiusPill: 999,
      minHeight: 44,
      minHeightSm: 36,
      fontSize: 0.875,
    },
    field: {
      radius: 2.4,
      minHeight: 44,
      fontSize: 1,
    },
  },
}
