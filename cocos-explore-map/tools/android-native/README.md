# 森林关卡安卓调试包

从森林工程根目录运行。安装 Creator 3.8.8、JDK 17、Android SDK 35、Build Tools 35.0.0、NDK r24、CMake 3.22.1（含 ninja）与 Gradle 8.13，按本机实际路径设置下列环境变量。Android Studio 可用 SDK Manager 安装 SDK 和 NDK。

```sh
export COCOS_CREATOR="/Applications/Cocos/Creator/3.8.8/CocosCreator.app/Contents/MacOS/CocosCreator"
export JAVA_HOME="/path/to/jdk-17"
export ANDROID_HOME="$HOME/Library/Android/sdk"
export NDK_ROOT="$ANDROID_HOME/ndk/24.0.8215888"
export CMAKE_HOME="$ANDROID_HOME/cmake/3.22.1"

# 若 gradle 8.13 已在 PATH 中，可省略此行。
export GRADLE_BIN="/path/to/gradle-8.13/bin/gradle"

python3 -I tools/android-native/export.py
python3 -I tools/android-native/assemble.py
```

1. 导出脚本用 Creator 3.8.8 编译 `assets/scenes/Explore.scene` 为 arm64 横屏游戏。在 macOS 上 CLI 只允许本机网络。导出项目位于 `build/android/proj/`，游戏资源在 `build/android/data/`，原生模板在 `native/engine/`。
2. 打包脚本复用以上导出，使用 JDK 17、Gradle 8.13、AGP 8.9.2、SDK/Build Tools 35、NDK r24 和 CMake 3.22.1（含 ninja）。原生代码或工程配置改变后重新编译。只改了游戏脚本或资源也先执行导出，再打包。
3. 独立包为 `build/android/proj/build/XuebaForest/outputs/apk/debug/XuebaForest-debug.apk`，包名 `com.example.xuebattl.forest`。命令分别输出日志位置 `build/f06-creator.log` 和 `build/f06-gradle.log`。导出与编译产物由森林工程的 Git 忽略规则覆盖。

指定模拟器序列号后可以安装并直接启动独立包：

```sh
"$ANDROID_HOME/platform-tools/adb" -s "$ANDROID_SERIAL" install -r build/android/proj/build/XuebaForest/outputs/apk/debug/XuebaForest-debug.apk
"$ANDROID_HOME/platform-tools/adb" -s "$ANDROID_SERIAL" shell am start -W -n com.example.xuebattl.forest/com.cocos.game.AppActivity
```
