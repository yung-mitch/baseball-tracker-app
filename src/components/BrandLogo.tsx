import { Image, StyleSheet } from "react-native";

import { Radius } from "@/constants/theme";

// The MLLB mark (batter and spray arc). The artwork has its own cream
// background, so it sits as a rounded tile on every theme, dark included.
// Decorative: the screen's title says what the screen is.
export function BrandLogo({ width = 160 }: { width?: number }) {
  return (
    <Image
      source={require("../../assets/images/logo-mark.png")}
      style={[styles.logo, { width, height: width * (634 / 862) }]}
      resizeMode="contain"
      accessibilityElementsHidden
      importantForAccessibility="no"
    />
  );
}

const styles = StyleSheet.create({
  logo: { alignSelf: "center", borderRadius: Radius.md },
});
