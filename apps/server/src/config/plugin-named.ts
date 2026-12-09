export function pluginNamed<Plugin>(
  name: string,
  plugins: Readonly<Record<string, Plugin>>,
): Plugin {
  const plugin = plugins[name];
  if (plugin === undefined) {
    throw new Error(`no plugin is named "${name}", only: ${Object.keys(plugins).join(", ")}`);
  }
  return plugin;
}
