export interface TemplateConfig {
  name: string
  value: string
  command: string
  args: (projectName: string) => string[]
  description: string
}

export const PROJECT_TEMPLATES: TemplateConfig[] = [
  {
    name: 'Vite (推荐, 快速)',
    value: 'vite',
    command: 'npm',
    args: (name: string) => ['create', 'vite@latest', name],
    description: '使用 Vite 快速构建前端项目',
  },
  {
    name: 'Vue (Vue CLI)',
    value: 'vue',
    command: 'npm',
    args: (name: string) => ['create', 'vue@latest', name],
    description: '使用 Vue 创建 Vue.js 项目',
  },
  {
    name: 'React (Create React App)',
    value: 'react',
    command: 'npx',
    args: (name: string) => ['create-react-app', name],
    description: '使用 Create React App 创建 React 项目',
  },
] as const
