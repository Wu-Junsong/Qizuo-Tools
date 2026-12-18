import { createPinia } from 'pinia'
import { createApp } from 'vue'
import '@qizuo/ui'
import App from './App.vue'
import { router } from './router'
import './styles/base.css'
import './styles/transitions.css'

const app = createApp(App)
app.use(createPinia())
app.use(router)
app.mount('#app')
