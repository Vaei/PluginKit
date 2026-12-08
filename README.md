# PluginKit

PluginKit packages an Unreal Engine code plugin for each engine version you choose, the way Fab does. It runs `RunUAT BuildPlugin` for each engine, checks the result and writes a zip you can submit to Fab or hand to people who can't compile from source.

![PluginKit after packaging PlayMontagePro for UE 5.8](docs/screenshot.png)

## Get it working

You need [Node.js](https://nodejs.org) 22 or later and Git.

1. Clone `https://github.com/Vaei/PluginKit` and run `update.cmd` in it. It builds PluginKit, installs it for your user and starts it.
2. Drop your plugin's folder onto the window, or click **+** and pick its `.uplugin`.
3. Tick the engines to build and click **Build**.

To remove a plugin from the list, right-click it and choose **Remove from List**, or select it and press Delete.

When the build succeeds, PluginKit opens `Documents\PluginKit\<Plugin>`. Inside are a folder and a zip such as `<Plugin>_5.8.zip` for each engine version, and a `Logs` folder.

To update, pull the repo and run `update.cmd` again with PluginKit closed. **Settings**, **Check for Updates** tells you when a newer version is tagged.

PluginKit finds engines installed by the Epic Games Launcher and source builds registered with the Unreal Engine registry. To use an engine it didn't find, open **Settings** and click **Add Engine...**.

## Command line

The installed app puts `pluginkit` on your user PATH. Open a new terminal after the first launch so it sees the change.

```
pluginkit build                                  # the plugin in the current folder, with its saved engines
pluginkit build Plugins/MyPlugin --engines 5.7,5.8 --zip both --parallel
pluginkit build --dry-run                        # print the RunUAT commands without running them
pluginkit engines                                # list engines; * marks the one used for each version
pluginkit config Plugins/MyPlugin --zip binaries # change the plugin's saved settings
```

`build` prints progress to stderr. With `--json` it prints a summary to stdout, including each engine's status, zips and errors. It exits with 0 when all engines succeed, 1 when a build fails and 2 when the input is wrong. Run `pluginkit --help` to see the options.

## When a build fails

Click the engine's row to see its log, then open the **Errors** tab and click an error to jump to that line. **Open Log File** opens the whole log. The logs are also in `Documents\PluginKit\<Plugin>\Logs`.

| What you see | What to do |
|---|---|
| The output folder is inside the plugin or the host project | BuildPlugin can't package into its own project. Pick another folder under **Settings**, **Output**. |
| An engine shows **Not installed on this machine** | That version is saved in the plugin's settings but isn't installed here. Install it or untick it. |
| A plugin shows **Not found** | The plugin moved. Click **Locate...** and pick its new `.uplugin`. |
| A parallel build fails with `MarketplaceRules.dll ... being used by another process` | Two engines compiled their Marketplace plugin rules into the same file at once. PluginKit rebuilds that engine on its own after the others finish. If it happens often, set **Run Engines** to **One at a Time**. |
| An engine shows **Old output is still in use** | After you stop a build, its compiler processes can hold files in the old output for a minute or two. PluginKit waits up to a minute for them. Build again a little later. |
| **Resave Unversioned Packages** fails | The resave opens the host `.uproject` in the oldest chosen engine, so that project has to open in that engine. Turn the option off, or build the project for that engine first. |

## Options

The **Commands** section under the options shows the exact commands **Build** runs for the ticked engines, and changes as you change the options.

The plugin's options are saved in `.pluginkit.json` next to its `.uplugin`. Commit it, and the settings move with the plugin. PluginKit never puts this file in a zip.

| Option | Effect |
|---|---|
| **Zip** | **Source** writes `<Plugin>_5.8.zip` without `Binaries`, for Fab. **Binaries** writes `<Plugin>_5.8_Binaries.zip` with them. **Both** writes the two zips. Zips never include `Intermediate`. |
| **Include FilterPlugin.ini** | Copies `Config/FilterPlugin.ini` into the package. When it's off, the file is left out of the zip. |
| **Set EngineVersion** | Sets `EngineVersion` in the packaged `.uplugin` to the engine's `Major.Minor.0`. |
| **Resave Unversioned Packages** | Before building, resaves the unversioned packages in the plugin's `Content` folder with the oldest chosen engine. |
| **Strict Includes** | Passes `-StrictIncludes` to catch includes that unity builds hide. It is on by default and makes builds take longer. |
| **Platforms** | Passes `-TargetPlatforms`, for example `Win64, Linux`. Leave it empty for the engine default. |

These options in **Settings** apply to all plugins:

- **Output**: where packages go. Each build replaces that engine's folder and zips first.
- **Run Engines**: build the chosen engines one after another or all at once.
- **Visual Studio**: pass `-VS2019` or `-VS2022` to RunUAT, or let it choose.
- **Engines**: when a version has more than one install, PluginKit uses the installed build when there is one. Pick another install for that version here.

## FAQ

**Where does the engine list come from? Can I add an engine that isn't registered?**

PluginKit reads the Epic Games Launcher's install list (`C:\ProgramData\Epic\UnrealEngineLauncher\LauncherInstalled.dat`) and the source builds registered under `HKCU\Software\Epic Games\Unreal Engine\Builds`. To add any other engine, open **Settings**, click **Add Engine...** and pick its root folder, which contains the `Engine` folder. Added engines are saved in `%APPDATA%\PluginKit\settings.json` and the command line uses them too.

**Does Strict Includes mean a non-unity build, IWYU, or both?**

It turns off unity builds and precompiled headers. BuildPlugin passes `-NoPCH -NoSharedPCH -DisableUnity` to UnrealBuildTool, so each source file has to include the headers it uses. It doesn't run the IWYU tool.

## Work on PluginKit

```
npm install
npm run dev        # run the app from source
npm run build      # then: node out/main/cli.js --help
npm run package    # unpacked app and installer in dist/
```
