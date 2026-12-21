/**
 * 离线中国省/市/区县三级行政区划树与标准化地域解析（纯函数，0 外网请求，0 外部依赖）
 * 用于常住地 (resident) 与籍贯 (hometown) 三级联动选择器及精准同城匹配。
 *
 * 性能分包架构（v4.0 Pilot）：
 * - 主包同步内置全部 34 省级 + 348 地级市轻量核心回退数据（~7 KB），冷启立即可用；
 * - 完整 3,237 个区县字典外置为 `public/lvct-china-regions.json`，由 `china-regions-loader.ts`
 *   在打开地域选择器时按需加载并注入 `hydrateChinaRegions(...)`；缺失时显式报错且保留省市回退与手填。
 */

export interface RegionDistrictNode {
    readonly code: string;
    readonly name: string;
}

export interface RegionCityNode {
    readonly code: string;
    readonly name: string;
    readonly districts: readonly RegionDistrictNode[];
}

export interface RegionProvinceNode {
    readonly code: string;
    readonly name: string;
    readonly shortName: string;
    readonly cities: readonly RegionCityNode[];
}

export type ContactLocationKind = "resident" | "hometown";

export interface ContactLocation {
    kind: ContactLocationKind;
    provinceCode?: string;
    provinceName?: string;
    cityCode?: string;
    cityName?: string;
    districtCode?: string;
    districtName?: string;
    /** 兼容旧自由文本或补充街道门牌等细节；选中标准省市区时仍保留原自定义描述以免丢字 */
    rawText?: string;
    /** 可选精确坐标（GCJ-02，高德选点回填）；仅本地结构化保存，绝不写入正文 */
    lng?: number;
    lat?: number;
}

export type MapAddressRole = "work" | "home" | "school" | "hometown";

export interface ContactLocations {
    resident?: ContactLocation;
    hometown?: ContactLocation;
    /** 地图主锚点手动偏好（可选，缺省时按身份/分组智能选点） */
    mapPrimaryRole?: MapAddressRole;
}

export const LOCATIONS_ATTR = "custom-lv-locations";
export const LEGACY_LOCATIONS_ATTR = "custom-lvct-locations";

export type RawDistrictTuple = readonly [code: string, name: string];
export type RawCityTuple = readonly [code: string, name: string, districts?: readonly RawDistrictTuple[]];
export type RawProvinceTuple = readonly [code: string, name: string, shortName: string, cities: readonly RawCityTuple[]];

export interface ChinaRegionsDataset {
    readonly version: 1;
    readonly provinces: readonly RawProvinceTuple[];
}

const CORE_CHINA_REGIONS: readonly RawProvinceTuple[] = [
    ["110000","北京市","北京",[["110100","北京市"]]],
    ["120000","天津市","天津",[["120100","天津市"]]],
    ["130000","河北省","河北",[["130100","石家庄市"],["130200","唐山市"],["130300","秦皇岛市"],["130400","邯郸市"],["130500","邢台市"],["130600","保定市"],["130700","张家口市"],["130800","承德市"],["130900","沧州市"],["131000","廊坊市"],["131100","衡水市"]]],
    ["140000","山西省","山西",[["140100","太原市"],["140200","大同市"],["140300","阳泉市"],["140400","长治市"],["140500","晋城市"],["140600","朔州市"],["140700","晋中市"],["140800","运城市"],["140900","忻州市"],["141000","临汾市"],["141100","吕梁市"]]],
    ["150000","内蒙古自治区","内蒙古",[["150100","呼和浩特市"],["150200","包头市"],["150300","乌海市"],["150400","赤峰市"],["150500","通辽市"],["150600","鄂尔多斯市"],["150700","呼伦贝尔市"],["150800","巴彦淖尔市"],["150900","乌兰察布市"],["152200","兴安盟"],["152500","锡林郭勒盟"],["152900","阿拉善盟"]]],
    ["210000","辽宁省","辽宁",[["210100","沈阳市"],["210200","大连市"],["210300","鞍山市"],["210400","抚顺市"],["210500","本溪市"],["210600","丹东市"],["210700","锦州市"],["210800","营口市"],["210900","阜新市"],["211000","辽阳市"],["211100","盘锦市"],["211200","铁岭市"],["211300","朝阳市"],["211400","葫芦岛市"]]],
    ["220000","吉林省","吉林",[["220100","长春市"],["220200","吉林市"],["220300","四平市"],["220400","辽源市"],["220500","通化市"],["220600","白山市"],["220700","松原市"],["220800","白城市"],["222400","延边朝鲜族自治州"]]],
    ["230000","黑龙江省","黑龙江",[["230100","哈尔滨市"],["230200","齐齐哈尔市"],["230300","鸡西市"],["230400","鹤岗市"],["230500","双鸭山市"],["230600","大庆市"],["230700","伊春市"],["230800","佳木斯市"],["230900","七台河市"],["231000","牡丹江市"],["231100","黑河市"],["231200","绥化市"],["232700","大兴安岭地区"]]],
    ["310000","上海市","上海",[["310100","上海市"]]],
    ["320000","江苏省","江苏",[["320100","南京市"],["320200","无锡市"],["320300","徐州市"],["320400","常州市"],["320500","苏州市"],["320600","南通市"],["320700","连云港市"],["320800","淮安市"],["320900","盐城市"],["321000","扬州市"],["321100","镇江市"],["321200","泰州市"],["321300","宿迁市"]]],
    ["330000","浙江省","浙江",[["330100","杭州市"],["330200","宁波市"],["330300","温州市"],["330400","嘉兴市"],["330500","湖州市"],["330600","绍兴市"],["330700","金华市"],["330800","衢州市"],["330900","舟山市"],["331000","台州市"],["331100","丽水市"]]],
    ["340000","安徽省","安徽",[["340100","合肥市"],["340200","芜湖市"],["340300","蚌埠市"],["340400","淮南市"],["340500","马鞍山市"],["340600","淮北市"],["340700","铜陵市"],["340800","安庆市"],["341000","黄山市"],["341100","滁州市"],["341200","阜阳市"],["341300","宿州市"],["341500","六安市"],["341600","亳州市"],["341700","池州市"],["341800","宣城市"]]],
    ["350000","福建省","福建",[["350100","福州市"],["350200","厦门市"],["350300","莆田市"],["350400","三明市"],["350500","泉州市"],["350600","漳州市"],["350700","南平市"],["350800","龙岩市"],["350900","宁德市"]]],
    ["360000","江西省","江西",[["360100","南昌市"],["360200","景德镇市"],["360300","萍乡市"],["360400","九江市"],["360500","新余市"],["360600","鹰潭市"],["360700","赣州市"],["360800","吉安市"],["360900","宜春市"],["361000","抚州市"],["361100","上饶市"]]],
    ["370000","山东省","山东",[["370100","济南市"],["370200","青岛市"],["370300","淄博市"],["370400","枣庄市"],["370500","东营市"],["370600","烟台市"],["370700","潍坊市"],["370800","济宁市"],["370900","泰安市"],["371000","威海市"],["371100","日照市"],["371300","临沂市"],["371400","德州市"],["371500","聊城市"],["371600","滨州市"],["371700","菏泽市"]]],
    ["410000","河南省","河南",[["410100","郑州市"],["410200","开封市"],["410300","洛阳市"],["410400","平顶山市"],["410500","安阳市"],["410600","鹤壁市"],["410700","新乡市"],["410800","焦作市"],["410900","濮阳市"],["411000","许昌市"],["411100","漯河市"],["411200","三门峡市"],["411300","南阳市"],["411400","商丘市"],["411500","信阳市"],["411600","周口市"],["411700","驻马店市"],["419000","省直辖县级行政区划"]]],
    ["420000","湖北省","湖北",[["420100","武汉市"],["420200","黄石市"],["420300","十堰市"],["420500","宜昌市"],["420600","襄阳市"],["420700","鄂州市"],["420800","荆门市"],["420900","孝感市"],["421000","荆州市"],["421100","黄冈市"],["421200","咸宁市"],["421300","随州市"],["422800","恩施土家族苗族自治州"],["429000","省直辖县级行政区划"]]],
    ["430000","湖南省","湖南",[["430100","长沙市"],["430200","株洲市"],["430300","湘潭市"],["430400","衡阳市"],["430500","邵阳市"],["430600","岳阳市"],["430700","常德市"],["430800","张家界市"],["430900","益阳市"],["431000","郴州市"],["431100","永州市"],["431200","怀化市"],["431300","娄底市"],["433100","湘西土家族苗族自治州"]]],
    ["440000","广东省","广东",[["440100","广州市"],["440200","韶关市"],["440300","深圳市"],["440400","珠海市"],["440500","汕头市"],["440600","佛山市"],["440700","江门市"],["440800","湛江市"],["440900","茂名市"],["441200","肇庆市"],["441300","惠州市"],["441400","梅州市"],["441500","汕尾市"],["441600","河源市"],["441700","阳江市"],["441800","清远市"],["441900","东莞市"],["442000","中山市"],["445100","潮州市"],["445200","揭阳市"],["445300","云浮市"]]],
    ["450000","广西壮族自治区","广西",[["450100","南宁市"],["450200","柳州市"],["450300","桂林市"],["450400","梧州市"],["450500","北海市"],["450600","防城港市"],["450700","钦州市"],["450800","贵港市"],["450900","玉林市"],["451000","百色市"],["451100","贺州市"],["451200","河池市"],["451300","来宾市"],["451400","崇左市"]]],
    ["460000","海南省","海南",[["460100","海口市"],["460200","三亚市"],["460300","三沙市"],["460400","儋州市"],["469000","省直辖县级行政区划"]]],
    ["500000","重庆市","重庆",[["500100","重庆市"]]],
    ["510000","四川省","四川",[["510100","成都市"],["510300","自贡市"],["510400","攀枝花市"],["510500","泸州市"],["510600","德阳市"],["510700","绵阳市"],["510800","广元市"],["510900","遂宁市"],["511000","内江市"],["511100","乐山市"],["511300","南充市"],["511400","眉山市"],["511500","宜宾市"],["511600","广安市"],["511700","达州市"],["511800","雅安市"],["511900","巴中市"],["512000","资阳市"],["513200","阿坝藏族羌族自治州"],["513300","甘孜藏族自治州"],["513400","凉山彝族自治州"]]],
    ["520000","贵州省","贵州",[["520100","贵阳市"],["520200","六盘水市"],["520300","遵义市"],["520400","安顺市"],["520500","毕节市"],["520600","铜仁市"],["522300","黔西南布依族苗族自治州"],["522600","黔东南苗族侗族自治州"],["522700","黔南布依族苗族自治州"]]],
    ["530000","云南省","云南",[["530100","昆明市"],["530300","曲靖市"],["530400","玉溪市"],["530500","保山市"],["530600","昭通市"],["530700","丽江市"],["530800","普洱市"],["530900","临沧市"],["532300","楚雄彝族自治州"],["532500","红河哈尼族彝族自治州"],["532600","文山壮族苗族自治州"],["532800","西双版纳傣族自治州"],["532900","大理白族自治州"],["533100","德宏傣族景颇族自治州"],["533300","怒江傈僳族自治州"],["533400","迪庆藏族自治州"]]],
    ["540000","西藏自治区","西藏",[["540100","拉萨市"],["540200","日喀则市"],["540300","昌都市"],["540400","林芝市"],["540500","山南市"],["540600","那曲市"],["542500","阿里地区"]]],
    ["610000","陕西省","陕西",[["610100","西安市"],["610200","铜川市"],["610300","宝鸡市"],["610400","咸阳市"],["610500","渭南市"],["610600","延安市"],["610700","汉中市"],["610800","榆林市"],["610900","安康市"],["611000","商洛市"]]],
    ["620000","甘肃省","甘肃",[["620100","兰州市"],["620200","嘉峪关市"],["620300","金昌市"],["620400","白银市"],["620500","天水市"],["620600","武威市"],["620700","张掖市"],["620800","平凉市"],["620900","酒泉市"],["621000","庆阳市"],["621100","定西市"],["621200","陇南市"],["622900","临夏回族自治州"],["623000","甘南藏族自治州"]]],
    ["630000","青海省","青海",[["630100","西宁市"],["630200","海东市"],["632200","海北藏族自治州"],["632300","黄南藏族自治州"],["632500","海南藏族自治州"],["632600","果洛藏族自治州"],["632700","玉树藏族自治州"],["632800","海西蒙古族藏族自治州"]]],
    ["640000","宁夏回族自治区","宁夏",[["640100","银川市"],["640200","石嘴山市"],["640300","吴忠市"],["640400","固原市"],["640500","中卫市"]]],
    ["650000","新疆维吾尔自治区","新疆",[["650100","乌鲁木齐市"],["650200","克拉玛依市"],["650400","吐鲁番市"],["650500","哈密市"],["652300","昌吉回族自治州"],["652700","博尔塔拉蒙古自治州"],["652800","巴音郭楞蒙古自治州"],["652900","阿克苏地区"],["653000","克孜勒苏柯尔克孜自治州"],["653100","喀什地区"],["653200","和田地区"],["654000","伊犁哈萨克自治州"],["654200","塔城地区"],["654300","阿勒泰地区"],["659000","自治区直辖县级行政区划"]]],
    ["710000","台湾省","台湾",[["710100","台北市"],["710200","新北市"],["710300","台中市"],["710400","台南市"],["710500","高雄市"]]],
    ["810000","香港特别行政区","香港",[["810100","香港"]]],
    ["820000","澳门特别行政区","澳门",[["820100","澳门"]]],
];

export const CHINA_REGIONS: RegionProvinceNode[] = [];

export interface ResolvedChinaCity {
    provinceCode: string;
    provinceName: string;
    provinceShortName: string;
    cityCode: string;
    cityName: string;
    canonicalCity: string;
}

const CITY_BY_CODE = new Map<string, ResolvedChinaCity>();
const CITY_BY_ALIAS = new Map<string, ResolvedChinaCity>();
const PROVINCE_BY_CODE = new Map<string, RegionProvinceNode>();
const DISTRICT_BY_CODE = new Map<string, { province: RegionProvinceNode; city: RegionCityNode; district: RegionDistrictNode }>();

let regionsHydrated = false;
let regionsRevision = 0;
const regionListeners = new Set<() => void>();

export function normalizeChinaCityName(raw: string | undefined): string {
    if (!raw) return "";
    let s = raw.trim();
    if (!s) return "";
    // 去掉自治区/省前缀（例如 "四川省成都市" -> "成都市"）
    s = s.replace(/^[\u4e00-\u9fa5]{2,8}?(?:省|自治区|特别行政区)\s*/, "");
    // 去掉行政后缀
    s = s
        .replace(/(?:土家族苗族|藏族羌族|哈尼族彝族|壮族苗族|布依族苗族|苗族侗族|蒙古族藏族|朝鲜族|蒙古|哈萨克|白族|傣族|景颇族|傈僳族|彝族|藏族|回族|维吾尔族)自治州$/, "")
        .replace(/(?:市|地区|自治州|盟|特别行政区|省)$/, "")
        .trim();
    return s;
}

function rebuildRegionsIndex(rawProvinces: readonly RawProvinceTuple[], hydrated: boolean): void {
    const nodes: RegionProvinceNode[] = rawProvinces.map(([code, name, shortName, cities]) => ({
        code,
        name,
        shortName,
        cities: cities.map(([cityCode, cityName, districts = []]) => ({
            code: cityCode,
            name: cityName,
            districts: districts.map(([dCode, dName]) => ({ code: dCode, name: dName })),
        })),
    }));

    CHINA_REGIONS.splice(0, CHINA_REGIONS.length, ...nodes);
    PROVINCE_BY_CODE.clear();
    CITY_BY_CODE.clear();
    CITY_BY_ALIAS.clear();
    DISTRICT_BY_CODE.clear();

    for (const prov of CHINA_REGIONS) {
        PROVINCE_BY_CODE.set(prov.code, prov);
        for (const city of prov.cities) {
            if (/直辖县级行政区划/.test(city.name)) continue;
            const canonicalCity = normalizeChinaCityName(city.name) || city.name;
            const resolved: ResolvedChinaCity = {
                provinceCode: prov.code,
                provinceName: prov.name,
                provinceShortName: prov.shortName,
                cityCode: city.code,
                cityName: city.name,
                canonicalCity,
            };
            CITY_BY_CODE.set(city.code, resolved);
            CITY_BY_ALIAS.set(city.name, resolved);
            CITY_BY_ALIAS.set(canonicalCity, resolved);
        }
        for (const city of prov.cities) {
            if (/直辖县级行政区划/.test(city.name)) {
                CITY_BY_CODE.set(city.code, {
                    provinceCode: prov.code,
                    provinceName: prov.name,
                    provinceShortName: prov.shortName,
                    cityCode: city.code,
                    cityName: city.name,
                    canonicalCity: city.name,
                });
            }
            for (const dist of city.districts) {
                DISTRICT_BY_CODE.set(dist.code, { province: prov, city, district: dist });
            }
        }
    }

    regionsHydrated = hydrated;
    regionsRevision += 1;
    for (const listener of regionListeners) {
        try { listener(); } catch {}
    }
}

rebuildRegionsIndex(CORE_CHINA_REGIONS, false);

export function isChinaRegionsHydrated(): boolean {
    return regionsHydrated;
}

export function getChinaRegionsRevision(): number {
    return regionsRevision;
}

export function subscribeChinaRegions(listener: () => void): () => void {
    regionListeners.add(listener);
    return () => {
        regionListeners.delete(listener);
    };
}

export function isValidChinaRegionsDataset(raw: unknown): raw is ChinaRegionsDataset {
    if (!raw || typeof raw !== "object") return false;
    const rec = raw as Partial<ChinaRegionsDataset>;
    return (
        rec.version === 1
        && Array.isArray(rec.provinces)
        && rec.provinces.length >= 34
        && rec.provinces.every((p) => Array.isArray(p) && typeof p[0] === "string" && typeof p[1] === "string" && Array.isArray(p[3]))
    );
}

export function hydrateChinaRegions(provinces: readonly RawProvinceTuple[]): void {
    if (!Array.isArray(provinces) || provinces.length === 0) {
        throw new Error("区县行政区划数据为空");
    }
    rebuildRegionsIndex(provinces, true);
}

export function resetChinaRegionsCoreForTest(): void {
    rebuildRegionsIndex(CORE_CHINA_REGIONS, false);
}

export function getProvinceByCode(code: string | undefined): RegionProvinceNode | undefined {
    return code ? PROVINCE_BY_CODE.get(code.trim()) : undefined;
}

export function getCitiesByProvinceCode(provinceCode: string | undefined): readonly RegionCityNode[] {
    return getProvinceByCode(provinceCode)?.cities ?? [];
}

export function getDistrictsByCityCode(provinceCode: string | undefined, cityCode: string | undefined): readonly RegionDistrictNode[] {
    const prov = getProvinceByCode(provinceCode);
    if (!prov || !cityCode) return [];
    return prov.cities.find((c) => c.code === cityCode.trim())?.districts ?? [];
}

/** 四大直辖市辖区名（仅用于自由文本结构校验，避免将「北京小区」误判为北京；完整区县包仍按需懒加载）。 */
const MUNICIPALITY_DISTRICTS: Readonly<Record<string, readonly string[]>> = {
    北京: ["东城区", "西城区", "朝阳区", "丰台区", "石景山区", "海淀区", "门头沟区", "房山区", "通州区", "顺义区", "昌平区", "大兴区", "怀柔区", "平谷区", "密云区", "延庆区"],
    天津: ["和平区", "河东区", "河西区", "南开区", "河北区", "红桥区", "东丽区", "西青区", "津南区", "北辰区", "武清区", "宝坻区", "滨海新区", "宁河区", "静海区", "蓟州区"],
    上海: ["黄浦区", "徐汇区", "长宁区", "静安区", "普陀区", "虹口区", "杨浦区", "闵行区", "宝山区", "嘉定区", "浦东新区", "金山区", "松江区", "青浦区", "奉贤区", "崇明区"],
    重庆: ["万州区", "涪陵区", "渝中区", "大渡口区", "江北区", "沙坪坝区", "九龙坡区", "南岸区", "北碚区", "綦江区", "大足区", "渝北区", "巴南区", "黔江区", "长寿区", "江津区", "合川区", "永川区", "南川区", "璧山区", "铜梁区", "潼南区", "荣昌区", "开州区", "梁平区", "武隆区", "城口县", "丰都县", "垫江县", "忠县", "云阳县", "奉节县", "巫山县", "巫溪县", "石柱土家族自治县", "秀山土家族苗族自治县", "酉阳土家族苗族自治县", "彭水苗族土家族自治县", "两江新区"],
};

const ADDRESS_LEAD_RE = /^(?:地址|住址|现居住地|现居地?|常住地?|家住|住在|位于)\s*[:：]?\s*/;
const SEP_AFTER_RE = /^[\s,，、·:：;；\-—/]*/;
const CITY_SUFFIX_BLOCK_RE = /^[场民]/;
const ADMIN_DISTRICT_HEAD_RE = /^([\u4e00-\u9fa5]{2,4}?)(区|县|市|旗)/;
const GENERIC_ADMIN_TAIL_RE = /(?:小区|社区|园区|校区|厂区|街区|片区|城区|郊区|市区|景区|港区|库区|战区|军区|矿区|林区|牧区|灾区|疫区|辖区|地区|特区|开发区|工业区|商业区|住宅区|生活区|院区|市场|超市|菜场|夜市|集市|城市|都市|闹市)$/;
const KNOWN_NON_ADMIN_ZONE_TOKENS = new Set(["高新区", "经开区", "经济技术开发区"]);

function isMunicipalityProvince(prov: RegionProvinceNode): boolean {
    return prov.name.endsWith("市") || prov.name.endsWith("特别行政区");
}

function impliedCityOfProvince(prov: RegionProvinceNode): ResolvedChinaCity | undefined {
    const city = prov.cities.find((c) => !/直辖县级行政区划/.test(c.name));
    return city ? CITY_BY_CODE.get(city.code) : undefined;
}

/** 精确匹配：编码、城市全称/规范简称（不接受任意位置子串）。 */
export function resolveExactChinaCity(input: string | undefined): ResolvedChinaCity | null {
    if (!input) return null;
    const trimmed = input.trim();
    if (!trimmed) return null;
    if (CITY_BY_CODE.has(trimmed)) return CITY_BY_CODE.get(trimmed)!;
    const direct = CITY_BY_ALIAS.get(trimmed);
    if (direct) return direct;
    const stripped = normalizeChinaCityName(trimmed);
    if (stripped && CITY_BY_ALIAS.has(stripped)) {
        const hit = CITY_BY_ALIAS.get(stripped)!;
        const provPrefix = /^([\u4e00-\u9fa5]{2,10}?)(?:省|自治区|特别行政区)\s*/.exec(trimmed);
        if (provPrefix) {
            const rawName = provPrefix[1];
            const prov = CHINA_REGIONS.find((p) => p.name.startsWith(rawName) && (p.name.endsWith("省") || p.name.endsWith("自治区") || p.name.endsWith("特别行政区")))
                ?? CHINA_REGIONS.find((p) => p.shortName === rawName);
            // 省前缀必须与城市所属省一致，避免“河北省 深圳市”被整段归一成深圳市
            if (!prov || prov.code !== hit.provinceCode) return null;
        }
        return hit;
    }
    return null;
}

/** 精确匹配省全称或简称（仅整段文本）。 */
export function resolveExactChinaProvince(input: string | undefined): RegionProvinceNode | null {
    if (!input) return null;
    const trimmed = input.trim();
    if (!trimmed) return null;
    return CHINA_REGIONS.find((p) => p.name === trimmed || p.shortName === trimmed) ?? null;
}

function isValidDistrictHead(tail: string, city: ResolvedChinaCity): boolean {
    const dm = ADMIN_DISTRICT_HEAD_RE.exec(tail);
    if (!dm) return false;
    const token = dm[0];
    if (GENERIC_ADMIN_TAIL_RE.test(token)) return false;
    const prov = PROVINCE_BY_CODE.get(city.provinceCode);
    const cityNode = prov?.cities.find((c) => c.code === city.cityCode);
    const official = Boolean(cityNode?.districts.some((d) => d.name === token))
        || Boolean(MUNICIPALITY_DISTRICTS[city.provinceShortName]?.includes(token));
    if (official) return true;
    if (KNOWN_NON_ADMIN_ZONE_TOKENS.has(token)) return true;
    // 新区/开发区/园区等非正式行政区名不得当作合法区县，避免“杭州湾新区”被当作杭州区县
    if (/^\S+(?:新区|园区|开发区|保税区|自贸区|合作区|示范区|实验区)$/.test(token)) return false;
    // 区县包已加载时，非正式区县名（如“湾新区”）一律收紧拒绝
    if (isChinaRegionsHydrated()) return false;
    return true;
}

function validAfterBareCity(rest: string, city: ResolvedChinaCity): boolean {
    if (!rest) return true;
    // 分隔符不是充分边界：必须继续校验分隔符之后的剩余内容，防止「北京 小区」「上海 花园3号楼」「北京 市场」绕过
    const tail = /^[\s,，、·:：;；\-—/]/.test(rest) ? rest.replace(SEP_AFTER_RE, "") : rest;
    if (!tail) return true;
    if (tail.startsWith("市")) return !CITY_SUFFIX_BLOCK_RE.test(tail.slice(1));
    return isValidDistrictHead(tail, city);
}

function findDistrictForCity(city: ResolvedChinaCity, text: string): { code?: string; name: string } | undefined {
    const prov = PROVINCE_BY_CODE.get(city.provinceCode);
    const cityNode = prov?.cities.find((c) => c.code === city.cityCode);
    let hit: RegionDistrictNode | undefined;
    let bestScore = -1;
    for (const d of cityNode?.districts ?? []) {
        if (d.name.length >= 2 && text.includes(d.name)) {
            const sc = d.name.length * 10 + 100;
            if (sc > bestScore) { bestScore = sc; hit = d; }
        } else {
            const shortD = d.name.replace(/(?:区|县|市|街道|镇)$/, "");
            if (shortD.length >= 2 && text.includes(shortD)) {
                const sc = shortD.length * 8;
                if (sc > bestScore) { bestScore = sc; hit = d; }
            }
        }
    }
    if (hit) return { code: hit.code, name: hit.name };
    const munNames = MUNICIPALITY_DISTRICTS[city.provinceShortName];
    if (munNames) {
        // 优先完整区县名，再匹配去后缀短名（如 浦东新区/浦东）
        const full = munNames.find((n) => text.includes(n));
        if (full) return { name: full };
    }
    return undefined;
}

function buildCityLocation(city: ResolvedChinaCity, text: string, kind: ContactLocationKind): ContactLocation {
    const district = findDistrictForCity(city, text);
    return {
        kind,
        provinceCode: city.provinceCode,
        provinceName: city.provinceName,
        cityCode: city.cityCode,
        cityName: city.cityName,
        ...(district ? { ...(district.code ? { districtCode: district.code } : {}), districtName: district.name } : {}),
        rawText: text,
    };
}

function buildProvinceOnlyLocation(prov: RegionProvinceNode, text: string, kind: ContactLocationKind): ContactLocation {
    return { kind, provinceCode: prov.code, provinceName: prov.name, rawText: text };
}

/** 自由文本结构解析：只认带明确行政区划结构的写法；冲突或无结构返回 null（不猜）。 */
interface StructuredCityAnalysis {
    city: ResolvedChinaCity | null;
    conflict: boolean;
    provinces: RegionProvinceNode[];
}

function analyzeStructuredCityText(text: string): StructuredCityAnalysis {
    const cleaned = text.trim();
    if (!cleaned) return { city: null, conflict: false, provinces: [] };
    const exactCity = resolveExactChinaCity(cleaned);
    if (exactCity) return { city: exactCity, conflict: false, provinces: [] };
    const exactProv = resolveExactChinaProvince(cleaned);
    if (exactProv) {
        return {
            city: isMunicipalityProvince(exactProv) ? impliedCityOfProvince(exactProv) ?? null : null,
            conflict: false,
            provinces: [exactProv],
        };
    }
    const lead = ADDRESS_LEAD_RE.exec(cleaned);
    const start = lead ? lead[0].length : 0;
    const content = cleaned.slice(start);

    const candidates = new Map<string, ResolvedChinaCity>();
    const add = (city: ResolvedChinaCity | undefined) => { if (city) candidates.set(city.cityCode, city); };

    // 1) 显式城市全称（如 成都市/北京市/海南藏族自治州），要求带边界：市后不接 场/民；无行政后缀的（香港/澳门）后接区县或分隔符
    for (const prov of CHINA_REGIONS) {
        for (const city of prov.cities) {
            if (/直辖县级行政区划/.test(city.name)) continue;
            const hasAdminSuffix = /(?:市|自治州|地区|盟)$/.test(city.name);
            let idx = cleaned.indexOf(city.name);
            while (idx >= 0) {
                const after = cleaned.slice(idx + city.name.length);
                const resolvedCity = CITY_BY_CODE.get(city.code);
                if (hasAdminSuffix
                    ? !(city.name.endsWith("市") && CITY_SUFFIX_BLOCK_RE.test(after))
                    : (!after || (resolvedCity ? validAfterBareCity(after, resolvedCity) : false))) {
                    add(resolvedCity);
                }
                idx = cleaned.indexOf(city.name, idx + 1);
            }
        }
    }

    // 2) 显式省全称：直辖市/特区直接指向本市；普通省份若后接本省城市简称或全称也成立
    const fullProvinceHits: RegionProvinceNode[] = [];
    for (const prov of CHINA_REGIONS) {
        let idx = cleaned.indexOf(prov.name);
        let found = false;
        while (idx >= 0) {
            const afterProv = cleaned.slice(idx + prov.name.length);
            if (prov.name.endsWith("市") && CITY_SUFFIX_BLOCK_RE.test(afterProv)) {
                idx = cleaned.indexOf(prov.name, idx + 1);
                continue;
            }
            found = true;
            if (isMunicipalityProvince(prov)) {
                add(impliedCityOfProvince(prov));
            } else {
                const rest = afterProv.replace(SEP_AFTER_RE, "");
                for (const city of prov.cities) {
                    if (/直辖县级行政区划/.test(city.name)) continue;
                    const canonical = normalizeChinaCityName(city.name) || city.name;
                    if (rest.startsWith(city.name) || rest.startsWith(canonical)) add(CITY_BY_CODE.get(city.code));
                }
            }
            idx = cleaned.indexOf(prov.name, idx + 1);
        }
        if (found) fullProvinceHits.push(prov);
    }

    // 3. 省简称（仅文本开头）：浙江杭州西湖区 / 上海浦东新区 / 吉林长春；省全称开头（如“吉林省长春市”）不在此步处理
    const startsWithProvinceFull = CHINA_REGIONS.some((p) => content.startsWith(p.name));
    for (const prov of CHINA_REGIONS) {
        const afterProvAtStart = content.startsWith(prov.shortName)
            ? content.slice(prov.shortName.length).replace(SEP_AFTER_RE, "")
            : "";
        if (afterProvAtStart && !startsWithProvinceFull) {
            for (const city of prov.cities) {
                if (/直辖县级行政区划/.test(city.name)) continue;
                const canonical = normalizeChinaCityName(city.name) || city.name;
                const resolvedCity = CITY_BY_CODE.get(city.code);
                if (canonical.length < 2 || !resolvedCity) continue;
                if (afterProvAtStart.startsWith(canonical)) {
                    const rest = afterProvAtStart.slice(canonical.length);
                    if (validAfterBareCity(rest, resolvedCity)) add(resolvedCity);
                } else if (afterProvAtStart.startsWith(city.name) && city.name !== canonical) {
                    const rest = afterProvAtStart.slice(city.name.length);
                    if (validAfterBareCity(rest, resolvedCity)) add(resolvedCity);
                }
            }
        }
    }

    // 4) 开头短城市名 + 后接合法区县结构：深圳福田区 / 上海浦东新区 / 广州天河区……；拒绝 北京小区 / 广州小区 / 上海花园 / 深圳路 / 南京大厦
    if (content && !startsWithProvinceFull) {
        for (const prov of CHINA_REGIONS) {
            for (const city of prov.cities) {
                if (/直辖县级行政区划/.test(city.name)) continue;
                const canonical = normalizeChinaCityName(city.name) || city.name;
                if (canonical.length < 2 || !content.startsWith(canonical)) continue;
                const resolvedCity = CITY_BY_CODE.get(city.code);
                if (!resolvedCity) continue;
                const rest = content.slice(canonical.length);
                if (validAfterBareCity(rest, resolvedCity)) add(resolvedCity);
            }
        }
    }

    if (candidates.size === 1) {
        const city = [...candidates.values()][0];
        if (fullProvinceHits.length > 0 && !fullProvinceHits.some((p) => p.code === city.provinceCode)) {
            return { city: null, conflict: true, provinces: fullProvinceHits }; // 省与城市互相矛盾，视为冲突
        }
        return { city, conflict: false, provinces: fullProvinceHits };
    }
    if (candidates.size > 1) return { city: null, conflict: true, provinces: fullProvinceHits }; // 多城市冲突，不取第一个
    return { city: null, conflict: false, provinces: fullProvinceHits };
}

function resolveStructuredCityFromText(text: string): ResolvedChinaCity | null {
    return analyzeStructuredCityText(text).city;
}

/**
 * 将城市编码、规范城市名或带明确行政区划结构的文本解析为标准城市结构。
 * 自由文本不再做任意位置子串匹配：无法确定/冲突返回 null。
 */
export function resolveChinaCity(input: string | undefined): ResolvedChinaCity | null {
    if (!input) return null;
    const trimmed = input.trim();
    if (!trimmed) return null;
    const exact = resolveExactChinaCity(trimmed);
    if (exact) return exact;
    return resolveStructuredCityFromText(trimmed);
}

/** 由高德 adcode（6 位行政区划码）解析地级市；直辖县级/非法码返回 null。 */
export function resolveChinaCityByAdcode(adcode: string | undefined): ResolvedChinaCity | null {
    const code = typeof adcode === "string" ? adcode.trim() : "";
    if (!/^\d{6}$/.test(code)) return null;
    const direct = DISTRICT_BY_CODE.get(code);
    if (direct) {
        const city = CITY_BY_CODE.get(direct.city.code);
        if (city && !/直辖县级行政区划/.test(city.cityName)) return city;
    }
    const city = CITY_BY_CODE.get(`${code.slice(0, 4)}00`);
    if (city && !/直辖县级行政区划/.test(city.cityName)) return city;
    return null;
}

/**
 * 从自由文本中解析省/市/区结构：只在有明确行政区划结构时给出城市/区县；
 * 否则保留 rawText 并返回未确定（不再任意子串截取城市名）。
 */
export function parseChinaRegionFromText(
    rawText: string | undefined,
    kind: ContactLocationKind = "resident",
): ContactLocation | null {
    if (!rawText) return null;
    const cleaned = rawText.trim();
    if (!cleaned) return null;

    const exactCity = resolveExactChinaCity(cleaned);
    if (exactCity) return buildCityLocation(exactCity, cleaned, kind);
    const exactProv = resolveExactChinaProvince(cleaned);
    if (exactProv) {
        if (isMunicipalityProvince(exactProv)) {
            const city = impliedCityOfProvince(exactProv);
            if (city) return buildCityLocation(city, cleaned, kind);
        }
        return buildProvinceOnlyLocation(exactProv, cleaned, kind);
    }

    const analysis = analyzeStructuredCityText(cleaned);
    if (analysis.city) return buildCityLocation(analysis.city, cleaned, kind);
    if (analysis.conflict || analysis.provinces.length > 1) return { kind, rawText: cleaned };

    // 仅带区县完整名称（需已加载区县包）且不能有歧义：如 "苍溪县" / "四川省苍溪县"
    const lead = ADDRESS_LEAD_RE.exec(cleaned);
    const content = lead ? cleaned.slice(lead[0].length) : cleaned;
    const fullProv = analysis.provinces[0];
    const districtHits = new Map<string, { province: RegionProvinceNode; city: RegionCityNode; district: RegionDistrictNode }>();
    let bestLen = 0;
    for (const prov of CHINA_REGIONS) {
        if (fullProv && prov.code !== fullProv.code) continue;
        for (const city of prov.cities) {
            for (const d of city.districts) {
                if (d.name.length < 2) continue;
                const pos = content.indexOf(d.name);
                if (pos < 0) continue;
                // 区县名需在文本开头/分隔符/行政区划词之后出现，避免把“小区/市场”等词尾当区县
                const prev = pos === 0 ? "" : content[pos - 1];
                if (!(pos === 0 || /[\s,，、·:：;；\-—/省市区县旗]/.test(prev))) continue;
                if (d.name.length > bestLen) {
                    districtHits.clear();
                    bestLen = d.name.length;
                }
                if (d.name.length === bestLen) {
                    districtHits.set(`${city.code}:${d.code}`, { province: prov, city, district: d });
                }
            }
        }
    }
    if (districtHits.size === 1) {
        const hit = [...districtHits.values()][0];
        const resolvedCity = CITY_BY_CODE.get(hit.city.code);
        if (resolvedCity && !/直辖县级行政区划/.test(resolvedCity.cityName)) {
            return {
                kind,
                provinceCode: hit.province.code,
                provinceName: hit.province.name,
                cityCode: hit.city.code,
                cityName: hit.city.name,
                districtCode: hit.district.code,
                districtName: hit.district.name,
                rawText: cleaned,
            };
        }
        if (isMunicipalityProvince(hit.province) || /省直辖县级行政区划/.test(hit.city.name)) {
            return {
                kind,
                provinceCode: hit.province.code,
                provinceName: hit.province.name,
                cityCode: hit.city.code,
                cityName: hit.city.name,
                districtCode: hit.district.code,
                districtName: hit.district.name,
                rawText: cleaned,
            };
        }
    }

    // 仅匹配到省全称（不认简称子串，避免“北京小区”被判成北京）
    if (fullProv) return buildProvinceOnlyLocation(fullProv, cleaned, kind);

    return {
        kind,
        rawText: cleaned,
    };
}

export function normalizeContactLocation(raw: unknown, fallbackKind: ContactLocationKind): ContactLocation | undefined {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
    const rec = raw as Record<string, unknown>;
    const kind: ContactLocationKind = rec.kind === "hometown" || rec.kind === "resident" ? rec.kind : fallbackKind;
    const provinceCode = typeof rec.provinceCode === "string" ? rec.provinceCode.trim() || undefined : undefined;
    const provinceName = typeof rec.provinceName === "string" ? rec.provinceName.trim() || undefined : undefined;
    const cityCode = typeof rec.cityCode === "string" ? rec.cityCode.trim() || undefined : undefined;
    const cityName = typeof rec.cityName === "string" ? rec.cityName.trim() || undefined : undefined;
    const districtCode = typeof rec.districtCode === "string" ? rec.districtCode.trim() || undefined : undefined;
    const districtName = typeof rec.districtName === "string" ? rec.districtName.trim() || undefined : undefined;
    const rawText = typeof rec.rawText === "string" ? rec.rawText.trim() || undefined : undefined;
    const precise = normalizePreciseCoords(rec.lng, rec.lat);

    if (!provinceCode && !provinceName && !cityCode && !cityName && !districtCode && !districtName && !rawText && !precise) {
        return undefined;
    }

    // 若只有 code 或 name 缺省，自动补全标准名
    const resolvedCity = cityCode ? CITY_BY_CODE.get(cityCode) : (cityName ? resolveChinaCity(cityName) : null);
    const resolvedDist = districtCode ? DISTRICT_BY_CODE.get(districtCode) : undefined;
    const prov = (provinceCode ? PROVINCE_BY_CODE.get(provinceCode) : undefined)
        ?? (resolvedCity ? PROVINCE_BY_CODE.get(resolvedCity.provinceCode) : undefined)
        ?? resolvedDist?.province;

    return {
        kind,
        ...(prov ? { provinceCode: prov.code, provinceName: prov.name } : { ...(provinceCode ? { provinceCode } : {}), ...(provinceName ? { provinceName } : {}) }),
        ...(resolvedCity ? { cityCode: resolvedCity.cityCode, cityName: resolvedCity.cityName } : { ...(cityCode ? { cityCode } : {}), ...(cityName ? { cityName } : {}) }),
        ...(resolvedDist ? { districtCode: resolvedDist.district.code, districtName: resolvedDist.district.name } : { ...(districtCode ? { districtCode } : {}), ...(districtName ? { districtName } : {}) }),
        ...(rawText ? { rawText } : {}),
        ...(precise ? { lng: precise.lng, lat: precise.lat } : {}),
    };
}

/** 精确坐标归一：仅接受有限数值且经纬度在合法范围内的成对值，保留 6 位小数。 */
export function normalizePreciseCoords(
    lng: unknown,
    lat: unknown,
): { lng: number; lat: number } | null {
    if (typeof lng !== "number" || typeof lat !== "number") return null;
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
    if (lng < -180 || lng > 180 || lat < -90 || lat > 90) return null;
    return { lng: Math.round(lng * 1e6) / 1e6, lat: Math.round(lat * 1e6) / 1e6 };
}

export function normalizeContactLocations(raw: unknown): ContactLocations {
    if (!raw) return {};
    if (Array.isArray(raw)) {
        const result: ContactLocations = {};
        for (const item of raw) {
            if (!item || typeof item !== "object") continue;
            const kind = (item as { kind?: unknown }).kind === "hometown" ? "hometown" : "resident";
            const norm = normalizeContactLocation(item, kind);
            if (norm) {
                if (norm.kind === "resident" && !result.resident) result.resident = norm;
                if (norm.kind === "hometown" && !result.hometown) result.hometown = norm;
            }
        }
        return result;
    }
    if (typeof raw === "object") {
        const obj = raw as Record<string, unknown>;
        const resident = normalizeContactLocation(obj.resident, "resident");
        const hometown = normalizeContactLocation(obj.hometown, "hometown");
        const rawPrimary = obj.mapPrimaryRole;
        const mapPrimaryRole: MapAddressRole | undefined =
            rawPrimary === "work" || rawPrimary === "home" || rawPrimary === "school" || rawPrimary === "hometown"
                ? rawPrimary
                : undefined;
        return {
            ...(resident ? { resident } : {}),
            ...(hometown ? { hometown } : {}),
            ...(mapPrimaryRole ? { mapPrimaryRole } : {}),
        };
    }
    return {};
}

export function parseContactLocationsAttr(raw: unknown): ContactLocations {
    if (!raw) return {};
    if (typeof raw === "object") return normalizeContactLocations(raw);
    if (typeof raw !== "string") return {};
    const trimmed = raw.trim();
    if (!trimmed) return {};
    try {
        return normalizeContactLocations(JSON.parse(decodeURIComponent(trimmed)));
    } catch {
        try {
            return normalizeContactLocations(JSON.parse(trimmed));
        } catch {
            return {};
        }
    }
}

export function serializeContactLocationsAttr(locations: ContactLocations): string {
    const clean = normalizeContactLocations(locations);
    if (!clean.resident && !clean.hometown && !clean.mapPrimaryRole) return "";
    return encodeURIComponent(JSON.stringify(clean));
}

export function formatContactLocation(loc: ContactLocation | undefined): string {
    if (!loc) return "";
    const parts: string[] = [];
    if (loc.provinceName) parts.push(loc.provinceName);
    if (loc.cityName && loc.cityName !== loc.provinceName) parts.push(loc.cityName);
    if (loc.districtName) parts.push(loc.districtName);
    if (parts.length > 0) return parts.join(" · ");
    return loc.rawText?.trim() ?? "";
}

export function isSameCityLocation(a: ContactLocation | string | undefined, b: ContactLocation | string | undefined): boolean {
    const resolveLoc = (v: ContactLocation | string | undefined): ResolvedChinaCity | null => {
        if (!v) return null;
        if (typeof v === "string") return resolveChinaCity(v);
        if (v.cityCode && CITY_BY_CODE.has(v.cityCode)) return CITY_BY_CODE.get(v.cityCode)!;
        if (v.cityName) return resolveChinaCity(v.cityName);
        if (v.rawText) return resolveChinaCity(v.rawText);
        return null;
    };
    const ca = resolveLoc(a);
    const cb = resolveLoc(b);
    if (ca && cb) return ca.cityCode === cb.cityCode;
    const rawA = typeof a === "string" ? normalizeChinaCityName(a) : normalizeChinaCityName(a?.cityName || a?.rawText);
    const rawB = typeof b === "string" ? normalizeChinaCityName(b) : normalizeChinaCityName(b?.cityName || b?.rawText);
    return Boolean(rawA && rawB && rawA === rawB);
}
