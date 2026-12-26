const { withInfoPlist, withAppDelegate } = require("expo/config-plugins");

const SCENE_MANIFEST = {
  UIApplicationSupportsMultipleScenes: false,
  UISceneConfigurations: {
    UIWindowSceneSessionRoleApplication: [
      {
        UISceneConfigurationName: "Default Configuration",
        UISceneDelegateClassName: "SceneDelegate",
      },
    ],
  },
};

const APP_DELEGATE_SCENE_CONFIG_METHOD = [
  "#if os(iOS) || os(tvOS)",
  "  func application(",
  "    _ application: UIApplication,",
  "    configurationForConnecting connectingSceneSession: UISceneSession,",
  "    options: UIScene.ConnectionOptions",
  "  ) -> UISceneConfiguration {",
  "    let config = UISceneConfiguration(",
  '      name: "Default Configuration",',
  "      sessionRole: connectingSceneSession.role",
  "    )",
  "    config.delegateClass = SceneDelegate.self",
  "    return config",
  "  }",
  "#endif",
].join("\n");

const SCENE_DELEGATE_BLOCK = `#if os(iOS) || os(tvOS)
@objc(SceneDelegate)
class SceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?

  func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    guard let windowScene = scene as? UIWindowScene,
          let appDelegate = UIApplication.shared.delegate as? AppDelegate,
          let factory = appDelegate.reactNativeFactory else {
      return
    }

    if !connectionOptions.urlContexts.isEmpty {
      self.scene(scene, openURLContexts: connectionOptions.urlContexts)
    }
    for userActivity in connectionOptions.userActivities {
      self.scene(scene, continue: userActivity)
    }

    var sceneLaunchOptions = appDelegate.launchOptions ?? [:]
    if let urlContext = connectionOptions.urlContexts.first {
      sceneLaunchOptions[.url] = urlContext.url
    }

    let window = UIWindow(windowScene: windowScene)
    self.window = window
    appDelegate.window = window
    factory.startReactNative(
      withModuleName: "main",
      in: window,
      launchOptions: sceneLaunchOptions
    )
  }

  func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
    guard let appDelegate = UIApplication.shared.delegate as? AppDelegate else {
      return
    }
    for context in URLContexts {
      var options: [UIApplication.OpenURLOptionsKey: Any] = [
        .openInPlace: context.options.openInPlace,
      ]
      if let sourceApp = context.options.sourceApplication {
        options[.sourceApplication] = sourceApp
      }
      if let annotation = context.options.annotation {
        options[.annotation] = annotation
      }
      _ = appDelegate.application(UIApplication.shared, open: context.url, options: options)
    }
  }

  func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
    guard let appDelegate = UIApplication.shared.delegate as? AppDelegate else {
      return
    }
    _ = appDelegate.application(
      UIApplication.shared,
      continue: userActivity,
      restorationHandler: { _ in }
    )
  }
}
#endif`;

/**
 * Finds the closing brace index of a Swift class declaration, ignoring comments and string literals.
 */
function findClassClosingBrace(contents, classHeaderPattern) {
  const match = classHeaderPattern.exec(contents);
  if (!match) return -1;

  const openBraceIndex = contents.indexOf("{", match.index);
  if (openBraceIndex === -1) return -1;

  let depth = 0;
  let inLineComment = false;
  let inBlockComment = false;
  let inString = false;

  for (let i = openBraceIndex; i < contents.length; i++) {
    const ch = contents[i];
    const next = contents[i + 1];

    if (inLineComment) {
      if (ch === "\n") inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inString) {
      if (ch === "\\") {
        i++;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === "/" && next === "/") {
      inLineComment = true;
      i++;
    } else if (ch === "/" && next === "*") {
      inBlockComment = true;
      i++;
    } else if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function ensureImportUIKit(contents) {
  if (/^\s*import\s+UIKit\b/m.test(contents)) {
    return contents;
  }
  if (/^(?:internal\s+)?import\s+Expo\b.*\r?\n/m.test(contents)) {
    return contents.replace(
      /^((?:internal\s+)?import\s+Expo\b.*\r?\n)/m,
      "$1import UIKit\n"
    );
  }
  return `import UIKit\n${contents}`;
}

function ensureLaunchOptionsProperty(contents) {
  if (/\bvar\s+launchOptions\b/.test(contents)) {
    return contents;
  }
  if (/^[ \t]*var\s+window:\s*UIWindow\?/m.test(contents)) {
    return contents.replace(
      /^([ \t]*)(var\s+window:\s*UIWindow\?)/m,
      "$1$2\n$1var launchOptions: [UIApplication.LaunchOptionsKey: Any]?"
    );
  }
  return contents.replace(
    /(class\s+AppDelegate\s*:\s*ExpoAppDelegate\s*\{)/,
    "$1\n  var launchOptions: [UIApplication.LaunchOptionsKey: Any]?"
  );
}

function updateDidFinishLaunching(contents) {
  let next = contents;
  if (!/self\.launchOptions\s*=\s*launchOptions/.test(next)) {
    if (/^[ \t]*reactNativeFactory\s*=\s*factory\b/m.test(next)) {
      next = next.replace(
        /^([ \t]*)(reactNativeFactory\s*=\s*factory\b)/m,
        "$1$2\n$1self.launchOptions = launchOptions"
      );
    } else {
      next = next.replace(
        /(didFinishLaunchingWithOptions\s+launchOptions[^\{]*\{\r?\n)/,
        "$1    self.launchOptions = launchOptions\n"
      );
    }
  }

  const legacyWindowBlock =
    /(?:\r?\n)*[ \t]*#if os\(iOS\) \|\| os\(tvOS\)\r?\n[\s\S]*?UIScreen\.main\.bounds[\s\S]*?#endif(?:\r?\n)*/m;
  if (legacyWindowBlock.test(next)) {
    next = next.replace(legacyWindowBlock, "\n\n");
  }
  return next;
}

function insertConfigurationForConnecting(contents) {
  if (/configurationForConnecting\b/.test(contents)) {
    return contents;
  }
  const closingBrace = findClassClosingBrace(
    contents,
    /\bclass\s+AppDelegate\s*:\s*ExpoAppDelegate\b/
  );
  if (closingBrace === -1) {
    throw new Error("Could not find closing brace for AppDelegate class");
  }
  const before = contents.slice(0, closingBrace).replace(/\s*$/, "");
  const after = contents.slice(closingBrace);
  return `${before}\n\n${APP_DELEGATE_SCENE_CONFIG_METHOD}\n${after}`;
}

/**
 * Applies UIApplicationSceneManifest to iOS Info.plist for iOS 27+ UIScene lifecycle support.
 */
function applySceneManifest(infoPlist) {
  return {
    ...infoPlist,
    UIApplicationSceneManifest: {
      UIApplicationSupportsMultipleScenes: SCENE_MANIFEST.UIApplicationSupportsMultipleScenes,
      UISceneConfigurations: {
        UIWindowSceneSessionRoleApplication:
          SCENE_MANIFEST.UISceneConfigurations.UIWindowSceneSessionRoleApplication.map(
            (item) => ({ ...item })
          ),
      },
    },
  };
}

/**
 * Idempotently converts Expo 57 AppDelegate.swift to use SceneDelegate window creation.
 */
function applySceneDelegateToAppDelegate(contents) {
  if (/\bclass\s+SceneDelegate\b/.test(contents)) {
    return contents;
  }

  let next = ensureImportUIKit(contents);
  next = ensureLaunchOptionsProperty(next);
  next = updateDidFinishLaunching(next);
  next = insertConfigurationForConnecting(next);
  next = `${next.replace(/\s*$/, "")}\n\n${SCENE_DELEGATE_BLOCK}\n`;
  return next;
}

const withIosSceneDelegate = (config) => {
  config = withInfoPlist(config, (mod) => {
    mod.modResults = applySceneManifest(mod.modResults);
    return mod;
  });

  config = withAppDelegate(config, (mod) => {
    if (mod.modResults.language !== "swift") {
      throw new Error(
        `withIosSceneDelegate only supports Swift AppDelegate, got: ${mod.modResults.language}`
      );
    }
    mod.modResults.contents = applySceneDelegateToAppDelegate(mod.modResults.contents);
    return mod;
  });

  return config;
};

module.exports = withIosSceneDelegate;
module.exports.default = withIosSceneDelegate;
module.exports.applySceneManifest = applySceneManifest;
module.exports.applySceneDelegateToAppDelegate = applySceneDelegateToAppDelegate;
