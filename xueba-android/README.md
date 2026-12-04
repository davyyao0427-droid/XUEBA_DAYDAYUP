# 学霸天天练 Android

原生客户端使用 Kotlin、Jetpack Compose 和 Gradle。解压或克隆整个项目，保留同级的 `cocos-explore-map` 目录。安卓构建会从该目录读取设计图、色板、训练家与搭档资源。

## 本地运行

安装 JDK 17、Python 3、Android SDK Platform 35 和 Build Tools 35.0.0。设置 `JAVA_HOME` 和 `ANDROID_HOME`。第一次使用 Gradle Wrapper 时需要下载 Gradle 8.13 与 Maven 依赖。在本目录执行：

```sh
./gradlew :app:assembleDebug testDebugUnitTest
adb install -r app/build/outputs/apk/debug/app-debug.apk
adb shell am start -n com.example.xuebattl/cn.xueba.client.MainActivity
```

森林支持 Android 8.0（API 26）及以上的 arm64-v8a 设备。调试版默认连接宿主机的 Go API，模拟器地址是 `http://10.0.2.2:8081`。从登录页进入后可选择测试用户与分组。仅在本机试跑模拟数据时，构建命令加 `-PXUEBA_FAKE_DATA=true`。开发者验收流程与真机数据见同级森林工程 `reports/f10/交接说明.md`。

## 森林运行库

`forest-game/prebuilt/forest-game-debug.aar` 封装原生引擎、arm64 库、森林场景与游戏进程宿主。从下载的源码构建应用时，Gradle 自动使用该文件。引擎和第三方组件的随附声明位于同目录 `licenses/`。

修改森林逻辑、资源或宿主后，先进入同级 `cocos-explore-map`，参考 `tools/android-native/README.md` 用 Creator 3.8.8 导出并编译原生版。回到本目录，只要 `../cocos-explore-map/build/android/data/` 存在，安卓工程会从源码构建 `:forest-game`，生成可替换的运行库：

```sh
./gradlew :forest-game:bundleDebugAar :app:assembleDebug
cp forest-game/build/outputs/aar/forest-game-debug.aar forest-game/prebuilt/
```

如使用其他导出目录，向 Gradle 传入 `-PforestExport=/path/to/build/android`，自定义独立森林 APK 位置可传 `-PforestApk=/path/to/XuebaForest-debug.apk`。

## 接入自己的服务

发布测试版或正式版需分别提供 `XUEBA_STAGING_API_BASE` 或 `XUEBA_RELEASE_API_BASE`，值为实际 HTTPS 服务地址。正式账号登录、埋点 SDK、客服联系方式和发行签名由部署方配置，接口及接入位置见前端卡 10 的交接说明。
