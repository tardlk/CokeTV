export function sourceTemplate(language, name) {
    if (language === 'dr3') return `export default {
    meta: {
        navigation: false, // 点击影片时，true 按片名跨源搜索，false 打开本源详情
        searchable: false, // 本源是否支持按关键词搜索影片
        filterable: false, // 本源是否支持按年份、地区等条件筛选分类列表
        title: ${JSON.stringify(name)},
        lang: 'dr3',
    },
    rule: {
        host: '', // 站点根地址
    },
    // 在这里添加 home、category、search、detail、play 等方法。
};
`;
    throw Object.assign(new Error('只支持 drpy3 源'), {statusCode: 400});
}
