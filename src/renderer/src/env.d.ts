import type { PluginKitApi } from '../../shared/api';

declare global {
  interface Window {
    pluginkit: PluginKitApi;
  }
}
