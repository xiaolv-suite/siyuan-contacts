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

/**
 * 将城市编码或任意城市写法（如 "510100"、"成都"、"成都市"、"四川省成都市"）解析为标准城市结构
 */
export function resolveChinaCity(input: string | undefined): ResolvedChinaCity | null {
    if (!input) return null;
    const trimmed = input.trim();
    if (!trimmed) return null;

    if (CITY_BY_CODE.has(trimmed)) {
        return CITY_BY_CODE.get(trimmed)!;
    }

    const direct = CITY_BY_ALIAS.get(trimmed);
    if (direct) return direct;

    const stripped = normalizeChinaCityName(trimmed);
    if (stripped && CITY_BY_ALIAS.has(stripped)) {
        return CITY_BY_ALIAS.get(stripped)!;
    }

    // 自由文本包含匹配：优先匹配完整带"市/州/盟"的名字，再匹配短名（按长度降序避免误匹配）
    let best: ResolvedChinaCity | null = null;
    let bestScore = -1;
    for (const prov of CHINA_REGIONS) {
        const provMatched = trimmed.includes(prov.name) || trimmed.includes(prov.shortName);
        for (const city of prov.cities) {
            if (/直辖县级行政区划/.test(city.name)) continue;
            const canonical = normalizeChinaCityName(city.name) || city.name;
            if (trimmed.includes(city.name)) {
                const score = city.name.length * 10 + (provMatched ? 50 : 0);
                if (score > bestScore) {
                    bestScore = score;
                    best = CITY_BY_CODE.get(city.code)!;
                }
            } else if (canonical.length >= 2 && trimmed.includes(canonical)) {
                // 防止 "吉林省长春市" 把省名 "吉林" 误判成 "吉林市"
                const isProvincePrefix = canonical === prov.shortName && trimmed.includes(`${prov.shortName}省`);
                const score = canonical.length * 8 + (provMatched ? 40 : 0) - (isProvincePrefix ? 100 : 0);
                if (score > bestScore && score > 0) {
                    bestScore = score;
                    best = CITY_BY_CODE.get(city.code)!;
                }
            }
        }
    }
    return best;
}

/**
 * 从自由文本中解析完整的省/市/区三级结构，同时保留原始文本 rawText
 */
export function parseChinaRegionFromText(
    rawText: string | undefined,
    kind: ContactLocationKind = "resident",
): ContactLocation | null {
    if (!rawText) return null;
    const cleaned = rawText.trim();
    if (!cleaned) return null;

    const cityHit = resolveChinaCity(cleaned);
    if (cityHit) {
        const prov = PROVINCE_BY_CODE.get(cityHit.provinceCode);
        const cityNode = prov?.cities.find((c) => c.code === cityHit.cityCode);
        let districtHit: RegionDistrictNode | undefined;
        let districtScore = -1;
        if (cityNode) {
            for (const d of cityNode.districts) {
                if (cleaned.includes(d.name)) {
                    const sc = d.name.length * 10 + 100;
                    if (sc > districtScore) {
                        districtScore = sc;
                        districtHit = d;
                    }
                } else {
                    const shortD = d.name.replace(/(?:区|县|市|街道|镇)$/, "");
                    if (shortD.length >= 2 && cleaned.includes(shortD)) {
                        const sc = shortD.length * 8;
                        if (sc > districtScore) {
                            districtScore = sc;
                            districtHit = d;
                        }
                    }
                }
            }
        }
        return {
            kind,
            provinceCode: cityHit.provinceCode,
            provinceName: cityHit.provinceName,
            cityCode: cityHit.cityCode,
            cityName: cityHit.cityName,
            ...(districtHit ? { districtCode: districtHit.code, districtName: districtHit.name } : {}),
            rawText: cleaned,
        };
    }

    // 仅带区县完整名称（如 "苍溪县" / "四川省苍溪县" / "湖北省仙桃市"）时反推市与省
    let fallbackHit: { province: RegionProvinceNode; city: RegionCityNode; district: RegionDistrictNode } | null = null;
    let fallbackScore = -1;
    for (const prov of CHINA_REGIONS) {
        const provMatched = cleaned.includes(prov.name) || cleaned.includes(prov.shortName);
        for (const city of prov.cities) {
            for (const d of city.districts) {
                if (d.name.length >= 2 && cleaned.includes(d.name)) {
                    const sc = d.name.length * 10 + (provMatched ? 50 : 0);
                    if (sc > fallbackScore) {
                        fallbackScore = sc;
                        fallbackHit = { province: prov, city, district: d };
                    }
                }
            }
        }
    }
    if (fallbackHit) {
        return {
            kind,
            provinceCode: fallbackHit.province.code,
            provinceName: fallbackHit.province.name,
            cityCode: fallbackHit.city.code,
            cityName: fallbackHit.city.name,
            districtCode: fallbackHit.district.code,
            districtName: fallbackHit.district.name,
            rawText: cleaned,
        };
    }

    // 仅匹配到省份
    for (const prov of CHINA_REGIONS) {
        if (cleaned.includes(prov.name) || cleaned.includes(prov.shortName)) {
            return {
                kind,
                provinceCode: prov.code,
                provinceName: prov.name,
                rawText: cleaned,
            };
        }
    }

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
