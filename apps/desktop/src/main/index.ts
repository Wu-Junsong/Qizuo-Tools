import { app } from 'electron'
import { bootstrap } from './app/lifecycle'
import { registerPluginScheme } from './app/protocol'

app.setName('Qizuo Toolbox')
// 提示音由应用统一播放，不依赖用户手势（必须在 ready 之前设置）
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')

// qizuo-plugin:// 必须在 app.whenReady() 之前注册
registerPluginScheme()

void bootstrap()
