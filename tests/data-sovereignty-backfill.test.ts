import test from "node:test";
import assert from "node:assert/strict";
import {
    channelsSectionMarkdown,
    parseChannelsSectionMarkdown,
    CHANNELS_SECTION_ATTR,
} from "../src/domain/doc-section.ts";
import type { ContactChannel } from "../src/domain/person-channels.ts";

test("data-sovereignty: 通讯条目受控属性与正文标记契约", () => {
    assert.equal(CHANNELS_SECTION_ATTR, "custom-lvct-channels-section");
});

test("data-sovereignty: 存量隐藏多维通讯条目与正文列表无损双向转换", () => {
    const rawChannels: ContactChannel[] = [
        { id: "c1", type: "phone", label: "工作手机", value: "13800138000", isPrimary: true },
        { id: "c2", type: "phone", label: "备用号码", value: "13900139000" },
        { id: "c3", type: "wechat", label: "工作微信", value: "wx_work_01" },
        { id: "c4", type: "email", label: "常用邮箱", value: "contact@company.com" },
        { id: "c5", type: "address", label: "常驻地址", value: "四川省成都市武侯区高新南区", isPrimary: true },
        { id: "c6", type: "address", label: "家庭住址", value: "四川省绵阳市涪城区" },
        { id: "c7", type: "im", label: "飞书", value: "lark_user_123" },
        { id: "c8", type: "social", label: "领英 LinkedIn", value: "https://linkedin.com/in/test" },
    ];

    // 1. 序列化为思源笔记原生 Markdown 受控区块
    const markdown = channelsSectionMarkdown(rawChannels);
    assert.ok(markdown.startsWith("## 📞 通讯与联系方式"));
    assert.ok(markdown.includes("- 📱 **手机号** [工作手机]：13800138000 *(主)*\n{: custom-lvct-channel-id=\"c1\" }"));
    assert.ok(markdown.includes("- 📱 **手机号** [备用号码]：13900139000\n{: custom-lvct-channel-id=\"c2\" }"));
    assert.ok(markdown.includes("- 💬 **微信号** [工作微信]：wx_work_01\n{: custom-lvct-channel-id=\"c3\" }"));
    assert.ok(markdown.includes("- ✉️ **电子邮箱** [常用邮箱]：contact@company.com\n{: custom-lvct-channel-id=\"c4\" }"));
    assert.ok(markdown.includes("- 📍 **地址** [常驻地址]：四川省成都市武侯区高新南区 *(主)*\n{: custom-lvct-channel-id=\"c5\" }"));
    assert.ok(markdown.includes("- 📍 **地址** [家庭住址]：四川省绵阳市涪城区\n{: custom-lvct-channel-id=\"c6\" }"));
    assert.ok(markdown.includes("- 🗨️ **即时通讯** [飞书]：lark_user_123\n{: custom-lvct-channel-id=\"c7\" }"));
    assert.ok(markdown.includes("- 🌐 **社交主页** [领英 LinkedIn]：https://linkedin.com/in/test\n{: custom-lvct-channel-id=\"c8\" }"));

    // 2. 自愈读取：模拟从纯正文 Markdown 还原为 ContactChannel 结构化对象
    const restored = parseChannelsSectionMarkdown(markdown);
    assert.equal(restored.length, 8);
    assert.equal(restored[0].id, "c1");
    assert.equal(restored[0].type, "phone");
    assert.equal(restored[0].label, "工作手机");
    assert.equal(restored[0].value, "13800138000");
    assert.equal(restored[0].isPrimary, true);

    assert.equal(restored[4].id, "c5");
    assert.equal(restored[4].type, "address");
    assert.equal(restored[4].label, "常驻地址");
    assert.equal(restored[4].value, "四川省成都市武侯区高新南区");
    assert.equal(restored[4].isPrimary, true);

    assert.equal(restored[6].id, "c7");
    assert.equal(restored[6].type, "im");
    assert.equal(restored[6].label, "飞书");
    assert.equal(restored[6].value, "lark_user_123");
});

test("data-sovereignty: 容错解析用户手动在正文中编辑或简化的通讯条目", () => {
    const userEditedMarkdown = `
## 📞 通讯与联系方式

- 📱 **手机**：13666668888
- 💬 **微信**：my_wechat (主)
- ✉️ **邮箱**：me@test.org
- 📍 **常驻地**：北京市朝阳区
- **工号**：NO-9527
    `;

    const parsed = parseChannelsSectionMarkdown(userEditedMarkdown);
    assert.equal(parsed.length, 5);

    assert.equal(parsed[0].type, "phone");
    assert.equal(parsed[0].value, "13666668888");

    assert.equal(parsed[1].type, "wechat");
    assert.equal(parsed[1].value, "my_wechat");
    assert.equal(parsed[1].isPrimary, true);

    assert.equal(parsed[2].type, "email");
    assert.equal(parsed[2].value, "me@test.org");

    assert.equal(parsed[3].type, "address");
    assert.equal(parsed[3].value, "北京市朝阳区");

    assert.equal(parsed[4].type, "custom");
    assert.equal(parsed[4].label, "工号");
    assert.equal(parsed[4].value, "NO-9527");
});

test("data-sovereignty: 社交偏好与交往忌口档案正文受控区块渲染", async () => {
    const { socialPreferencesSectionMarkdown, SOCIAL_PREFERENCES_SECTION_ATTR } = await import("../src/domain/doc-section.ts");
    assert.equal(SOCIAL_PREFERENCES_SECTION_ATTR, "custom-lvct-social-preferences");

    const preferences = [
        { id: "spf-1", personDocId: "doc-1", category: "dietary" as const, content: "海鲜轻微过敏，偏好淮扬菜清淡", isTaboo: false, createdAt: 1, updatedAt: 1 },
        { id: "spf-2", personDocId: "doc-1", category: "beverage" as const, content: "喜冰美式不加糖、偏好普洱生茶", isTaboo: false, createdAt: 2, updatedAt: 2 },
        { id: "spf-3", personDocId: "doc-1", category: "taboos" as const, content: "请勿提及前东家纠纷", isTaboo: true, createdAt: 3, updatedAt: 3 },
    ];

    const md = socialPreferencesSectionMarkdown(preferences);
    assert.ok(md.startsWith("## 🌟 个人偏好与交往禁忌"));
    assert.ok(md.includes("- 🍲 **饮食偏好与忌口**：海鲜轻微过敏，偏好淮扬菜清淡 <!-- id:spf-1 -->"));
    assert.ok(md.includes("- ☕ **茶酒咖啡饮品**：喜冰美式不加糖、偏好普洱生茶 <!-- id:spf-2 -->"));
    assert.ok(md.includes("- 🚫 **敏感话题与雷区**：请勿提及前东家纠纷 *(忌口/雷区)* <!-- id:spf-3 -->"));
    assert.equal(socialPreferencesSectionMarkdown([]), "");
});

test("data-sovereignty: 彼此承诺与信诺履约约定正文受控区块渲染", async () => {
    const { promisesSectionMarkdown, PROMISES_SECTION_ATTR } = await import("../src/domain/doc-section.ts");
    assert.equal(PROMISES_SECTION_ATTR, "custom-lvct-promises");

    const promises = [
        { id: "prm-1", personDocId: "doc-1", direction: "i_promised" as const, title: "引荐半导体行业专家", detail: "微信群引荐并同步简历", promisedOn: "2026-11-20", dueOn: "2026-12-01", status: "pending" as const, createdAt: 1, updatedAt: 1 },
        { id: "prm-2", personDocId: "doc-1", direction: "they_promised" as const, title: "寄送新架构样品试用", promisedOn: "2026-10-15", fulfilledOn: "2026-10-22", status: "fulfilled" as const, createdAt: 2, updatedAt: 2 },
    ];

    const md = promisesSectionMarkdown(promises);
    assert.ok(md.startsWith("## 🤝 彼此承诺与信诺约定"));
    assert.ok(md.includes("- [ ] 2026-11-20 【我承诺对方】引荐半导体行业专家 —— 微信群引荐并同步简历 (约定：2026-12-01) <!-- id:prm-1 -->"));
    assert.ok(md.includes("- [x] 2026-10-15 【对方承诺我】寄送新架构样品试用 (已兑现：2026-10-22) <!-- id:prm-2 -->"));
    assert.equal(promisesSectionMarkdown([]), "");
});
