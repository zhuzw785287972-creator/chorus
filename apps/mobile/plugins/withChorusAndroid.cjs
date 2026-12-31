const { withSettingsGradle } = require("expo/config-plugins");

// 独立包不绑定上游 EAS 项目。Expo Observe 在原生模块初始化时就要求项目 ID。
module.exports = function withChorusAndroid(config) {
  return withSettingsGradle(config, (next) => {
    const marker = "expoAutolinking.useExpoModules()";
    const exclude = "expoAutolinking.exclude = (expoAutolinking.exclude ?: []) + ['expo-observe']";
    const source = next.modResults.contents;
    if (!source.includes(marker)) throw new Error("Missing Expo autolinking in settings.gradle");
    if (!source.includes(exclude)) {
      next.modResults.contents = source.replace(marker, `${exclude}\n${marker}`);
    }
    return next;
  });
};
