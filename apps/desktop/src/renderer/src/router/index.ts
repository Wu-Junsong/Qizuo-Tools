import { createRouter, createWebHashHistory, type RouteRecordRaw } from 'vue-router'
import AllView from '@/views/AllView.vue'
import FavoritesView from '@/views/FavoritesView.vue'
import RecentView from '@/views/RecentView.vue'
import CategoryView from '@/views/CategoryView.vue'
import ToolHostView from '@/views/ToolHostView.vue'
import ManagerView from '@/views/ManagerView.vue'
import SettingsView from '@/views/SettingsView.vue'
import AboutView from '@/views/AboutView.vue'

export const NAV_WHITELIST: readonly string[] = ['/settings', '/manager', '/about', '/']

const routes: RouteRecordRaw[] = [
  { path: '/', name: 'all', component: AllView },
  { path: '/favorites', name: 'favorites', component: FavoritesView },
  { path: '/recent', name: 'recent', component: RecentView },
  { path: '/category/:key', name: 'category', component: CategoryView, props: (route) => ({ categoryKey: String(route.params.key ?? '') }) },
  { path: '/tools/:id', name: 'tool', component: ToolHostView, props: true },
  { path: '/manager', name: 'manager', component: ManagerView },
  { path: '/manager/plugin/:id', name: 'manager-detail', component: ManagerView, props: true },
  { path: '/settings', name: 'settings', component: SettingsView },
  { path: '/about', name: 'about', component: AboutView },
  { path: '/overlay/screenshot', name: 'overlay-screenshot', component: () => import('@/overlays/ScreenshotOverlay.vue') },
  { path: '/overlay/color-pick', name: 'overlay-color-pick', component: () => import('@/overlays/ColorPickOverlay.vue') },
  { path: '/overlay/permission', name: 'overlay-permission', component: () => import('@/overlays/PermissionDialog.vue') },
  { path: '/overlay/record-region', name: 'overlay-record-region', component: () => import('@/overlays/RecordRegionOverlay.vue') },
  // 桌面日历小组件窗口（路由必须以 /overlay/ 开头：App.vue 靠 '#/overlay/' hash 判断窗口形态）
  { path: '/overlay/desktop-calendar', name: 'overlay-desktop-calendar', component: () => import('@/overlays/DesktopCalendar.vue') },
  // 日程到点桌面提醒弹窗（独立置顶小窗口，主进程经 CALENDAR_REMINDER_SHOW 弹出）
  { path: '/overlay/calendar-reminder', name: 'overlay-calendar-reminder', component: () => import('@/overlays/CalendarReminder.vue') },
  { path: '/:pathMatch(.*)*', redirect: '/' }
]

export const router = createRouter({
  history: createWebHashHistory(),
  routes
})
