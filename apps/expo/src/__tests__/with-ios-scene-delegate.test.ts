/// <reference types="jest" />
import withIosSceneDelegate, {
  applySceneDelegateToAppDelegate,
  applySceneManifest,
} from "../../plugins/withIosSceneDelegate";

const EXPO_57_APP_DELEGATE_SWIFT = `internal import Expo
import React
import ReactAppDependencyProvider

@main
class AppDelegate: ExpoAppDelegate {
  var window: UIWindow?

  var reactNativeDelegate: ExpoReactNativeFactoryDelegate?
  var reactNativeFactory: RCTReactNativeFactory?

  public override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    let delegate = ReactNativeDelegate()
    let factory = ExpoReactNativeFactory(delegate: delegate)
    delegate.dependencyProvider = RCTAppDependencyProvider()

    reactNativeDelegate = delegate
    reactNativeFactory = factory

#if os(iOS) || os(tvOS)
    window = UIWindow(frame: UIScreen.main.bounds)
    factory.startReactNative(
      withModuleName: "main",
      in: window,
      launchOptions: launchOptions)
#endif

    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  // Linking API
  public override func application(
    _ app: UIApplication,
    open url: URL,
    options: [UIApplication.OpenURLOptionsKey: Any] = [:]
  ) -> Bool {
    return super.application(app, open: url, options: options) || RCTLinkingManager.application(app, open: url, options: options)
  }

  // Universal Links
  public override func application(
    _ application: UIApplication,
    continue userActivity: NSUserActivity,
    restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void
  ) -> Bool {
    let result = RCTLinkingManager.application(application, continue: userActivity, restorationHandler: restorationHandler)
    return super.application(application, continue: userActivity, restorationHandler: restorationHandler) || result
  }
}

class ReactNativeDelegate: ExpoReactNativeFactoryDelegate {
  // Extension point for config-plugins

  override func sourceURL(for bridge: RCTBridge) -> URL? {
    // needed to return the correct URL for expo-dev-client.
    bridge.bundleURL ?? bundleURL()
  }

  override func bundleURL() -> URL? {
#if DEBUG
    return RCTBundleURLProvider.sharedSettings().jsBundleURL(forBundleRoot: ".expo/.virtual-metro-entry")
#else
    return Bundle.main.url(forResource: "main", withExtension: "jsbundle")
#endif
  }
}
`;

describe("withIosSceneDelegate", () => {
  test("applySceneManifest sets UIApplicationSceneManifest while preserving existing plist keys", () => {
    const input = {
      CFBundleDisplayName: "食衡",
      CFBundleVersion: "3",
    };

    const output = applySceneManifest(input);

    expect(output.CFBundleDisplayName).toBe("食衡");
    expect(output.CFBundleVersion).toBe("3");
    expect(output.UIApplicationSceneManifest).toEqual({
      UIApplicationSupportsMultipleScenes: false,
      UISceneConfigurations: {
        UIWindowSceneSessionRoleApplication: [
          {
            UISceneConfigurationName: "Default Configuration",
            UISceneDelegateClassName: "SceneDelegate",
          },
        ],
      },
    });
  });

  test("applySceneDelegateToAppDelegate converts Expo 57 AppDelegate.swift idempotently", () => {
    const converted = applySceneDelegateToAppDelegate(EXPO_57_APP_DELEGATE_SWIFT);

    expect(converted).toContain("import UIKit");
    expect(converted).toContain("internal import Expo");
    expect(converted).toContain("import React");
    expect(converted).toContain("import ReactAppDependencyProvider");
    expect(converted).toContain("var launchOptions: [UIApplication.LaunchOptionsKey: Any]?");
    expect(converted).toContain("self.launchOptions = launchOptions");
    expect(converted).not.toContain("UIScreen.main");
    expect(converted).not.toContain("UIWindow(frame:");

    // configurationForConnecting must NOT carry `override` (ExpoAppDelegate doesn't declare it)
    expect(converted).toContain("func application(\n    _ application: UIApplication,\n    configurationForConnecting connectingSceneSession: UISceneSession");
    expect(converted).toContain("config.delegateClass = SceneDelegate.self");
    expect(converted).not.toMatch(/override\s+func\s+application\([^)]*configurationForConnecting/);

    // SceneDelegate class + cold-start URL/activity forwarding + window setup
    expect(converted).toContain("@objc(SceneDelegate)");
    expect(converted).toContain("class SceneDelegate: UIResponder, UIWindowSceneDelegate");
    expect(converted).toContain("self.scene(scene, openURLContexts: connectionOptions.urlContexts)");
    expect(converted).toContain("self.scene(scene, continue: userActivity)");
    expect(converted).toContain("sceneLaunchOptions[.url] = urlContext.url");
    expect(converted).toContain("let window = UIWindow(windowScene: windowScene)");
    expect(converted).toContain("appDelegate.window = window");
    expect(converted).toContain('withModuleName: "main"');

    // Idempotent on repeat execution
    expect(applySceneDelegateToAppDelegate(converted)).toBe(converted);
  });

  test("default export registers iOS infoPlist and appDelegate mods", () => {
    expect(typeof withIosSceneDelegate).toBe("function");
    const configured = withIosSceneDelegate({
      name: "食衡",
      slug: "shiheng",
    });
    expect(configured.mods?.ios?.infoPlist).toBeDefined();
    expect(configured.mods?.ios?.appDelegate).toBeDefined();
  });
});
