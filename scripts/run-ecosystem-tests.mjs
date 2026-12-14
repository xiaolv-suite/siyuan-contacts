/* 生态可靠性 .cjs 用例的统一入口。
 * 用例本身是独立可跑的 node --test 文件；这里额外解析测试运行器的汇总行，
 * 让 CI 与发布日志都能看到「实际执行/通过/失败」的数量，而不是只看退出码。 */
import { spawn } from "node:child_process";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const target = path.join(root, "tests/ecosystem-reliability.test.cjs");

const child = spawn(process.execPath, ["--test", target], {
    cwd: root,
    stdio: ["inherit", "pipe", "inherit"],
});

let output = "";
child.stdout.on("data", (chunk) => {
    output += chunk.toString();
    process.stdout.write(chunk);
});

child.on("error", (error) => {
    console.error("生态可靠性测试启动失败：", error);
    process.exitCode = 1;
});

child.on("close", (code) => {
    const count = (label) => {
        const match = output.match(new RegExp(`(?:^|\\n)\\s*(?:ℹ|#)\\s*${label}\\s+(\\d+)`));
        return match ? Number(match[1]) : Number.NaN;
    };
    const executed = count("tests");
    const passed = count("pass");
    const failed = count("fail");
    console.log(`ECOSYSTEM_TESTS executed=${executed} passed=${passed} failed=${failed}`);
    if (code !== 0 || !Number.isFinite(executed) || executed === 0 || passed !== executed) {
        process.exitCode = code || 1;
    }
});
