"""Human reports and replay inputs; decimals remain exact in JSON."""
from __future__ import annotations

import json
import math
import uuid
from datetime import datetime
from decimal import Decimal
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo


def _json(value: Any) -> Any:
    if isinstance(value, Decimal):
        return str(value) if value.is_finite() else None
    if isinstance(value, float) and not math.isfinite(value):
        return None
    if isinstance(value, dict):
        return {str(k): _json(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_json(v) for v in value]
    if hasattr(value, "isoformat"):
        return value.isoformat()
    return value


def _text(value: Any) -> str:
    if value is None:
        return "未知 / 未提供"
    return str(value).replace("|", "\\|").replace("\n", " ")


def _candidate(candidate: dict[str, Any] | None) -> list[str]:
    if not candidate:
        return ["无符合当前约束的候选。"]
    lines = [f"合约：`{candidate['identifier']}`", "", "| 项目 | Python 计算结果 |", "| --- | --- |"]
    labels = {
        "quantity": "数量", "conservative_credit_usd": "保守净收权利金（每股 USD，未扣费用）",
        "mid_credit_usd": "Mid 参考权利金（每股 USD，非成交承诺）",
        "max_profit_usd": "最大净收益（USD）", "max_loss_usd": "最大损失（USD，含费用准备金）",
        "premium_total_usd": "总保费及费用准备金（USD）", "breakeven_at_expiry": "到期保本股价（USD）",
        "covered_shares": "实际覆盖股数", "uncovered_shares": "未覆盖股数", "actual_coverage": "实际覆盖比例（0–1）",
        "premium_budget_gap_usd": "保护保费预算缺口（USD）", "budget_fraction": "新增损失预算占比（0–1）",
        "buffer_fraction": "现价缓冲比例（0–1）", "intrinsic_value_usd": "每股内在价值（USD）",
        "time_value_usd": "每股时间价值（USD）", "time_value_fraction": "时间价值/现价（0–1）",
        "delta_verified": "Delta 已核验", "relative_value_assessment": "相对估值判断",
    }
    for key, label in labels.items():
        if key in candidate:
            lines.append(f"| {label} | {_text(candidate[key])} |")
    for name in ("short_leg", "long_leg", "put_leg", "call_leg"):
        leg = candidate.get(name)
        if leg:
            lines += ["", f"**{name}**：{_text(leg.get('identifier'))}；到期 {_text(leg.get('expiry'))}；"
                      f"行权价 {_text(leg.get('strike'))}；bid/ask {_text(leg.get('bid'))}/{_text(leg.get('ask'))}；"
                      f"乘数 {_text(leg.get('multiplier'))}；报价时间 {_text(leg.get('quote_asof'))}。"]
    if candidate.get("warnings"):
        lines += ["", "复核项：" + "；".join(map(_text, candidate["warnings"]))]
    return lines


def markdown(result: dict[str, Any]) -> str:
    mode = result["data_mode"]
    prefix = "DEMO · 人工构造数据 · " if mode == "DEMO" else ""
    lines = [f"# {prefix}Options Advisor {result['rules_version']} — {result['symbol']}", "",
             "## 结论", "", f"**{result['status']} · {result['strategy']} · {mode}**", "",
             "CANDIDATE 仅表示规则内候选，不是订单或收益优势证明；首选和备选互为替代。",
             "", "## 为什么", ""]
    lines += [f"- 通过：{_text(x)}" for x in result.get("matched_rules", [])]
    lines += [f"- 未通过/缺失：{_text(x)}" for x in result.get("failed_rules", [])]
    lines += ["", "## 首选 / 备选", "", "### 首选", "", *_candidate(result.get("primary_candidate")),
              "", "### 备选", "", *_candidate(result.get("alternative_candidate")), "", "## 成本与风险", ""]
    costs = result.get("cost_assumptions", {})
    lines += [f"每张每边费用估计（USD）：{_text(costs.get('fee_per_contract_per_side_usd'))}。",
              f"往返准备金：{_text(costs.get('round_trip_fee_formula'))}；不是已发生费用。",
              "测算不含税、指派融资成本、未来未知费用和股息；报价不保证成交。"]
    scenarios = result.get("scenario_table") or []
    if scenarios:
        lines += ["", "**仅为到期情景，不是到期前市值预测。比例按 0–1 表示。**", "",
                  "| 股价变动比例 | 不保护/同乘数正股盈亏 USD | 保护后/LEAP 盈亏 USD |", "| ---: | ---: | ---: |"]
        for row in scenarios:
            lines.append(f"| {_text(row.get('stock_change_fraction'))} | {_text(row.get('unprotected_pnl_usd', row.get('stock_pnl_for_multiplier_usd')))} | {_text(row.get('protected_pnl_usd', row.get('leap_pnl_at_expiry_usd')))} |")
    lines += ["", "## 为什么不选其他结构", ""]
    reasons = result.get("why_not_other_structures") or result.get("warnings") or ["其他结构未通过本次仓位优先级或指定场景约束；不自动切换策略。"]
    lines += [f"- {_text(x)}" for x in reasons]
    lines += ["", "## 数据缺口 / 下次检查条件", ""]
    lines += [f"- {_text(x)}" for x in result.get("warnings", [])]
    lines += [f"- {_text(x)}" for x in result.get("next_checks", [])]
    lines += ["", "### 数据来源与耗时", "", "| 字段/步骤 | 来源或源时间 | 实测耗时（秒） |", "| --- | --- | ---: |"]
    for key in ("source", "analysis_at", "daily_bar_asof", "underlying_asof", "quote_asof", "fetched_at"):
        lines.append(f"| {key} | {_text(result.get(key))} | — |")
    timings = result.get("timings", result.get("step_timings", []))
    if isinstance(timings, dict):
        timings = [{"step": key, "elapsed_seconds": value} for key, value in timings.items()]
    for step in timings:
        lines.append(f"| {_text(step.get('step', step.get('name')))} | {_text(step.get('source'))} | {_text(step.get('elapsed_seconds'))} |")
    lines.append(f"| Python 分析 | 当前标准化输入 | {_text(result.get('analysis_elapsed_seconds'))} |")
    lines.append(f"| 总墙钟耗时 | 输入/采集/分析，不含报告序列化；并行耗时不相加 | {_text(result.get('total_elapsed_seconds'))} |")
    lines += ["", f"规则：{result['rules_version']}；输入快照：{result['input_snapshot_id']}。抓取时间不代表行情时间。"]
    return "\n".join(lines) + "\n"


def save(result: dict[str, Any], normalized_input: dict[str, Any], data_dir: Path) -> tuple[Path, Path]:
    now = datetime.now(ZoneInfo("America/New_York"))
    root = data_dir / "options_advisor" / now.date().isoformat() / f"run-{now.strftime('%H%M%S')}-{uuid.uuid4().hex[:8]}"
    root.mkdir(parents=True, exist_ok=False)
    allowed = {"symbol", "intent", "conviction_approved", "shares", "position_state", "allow_add_risk", "has_open_options", "max_new_loss_usd", "hedge", "leap", "costs", "events", "analysis_at", "daily_bars", "underlying", "contracts", "data_mode", "fetched_at", "source", "timings", "step_timings", "data_warnings"}
    payload = {"normalized_input": _json({key: value for key, value in normalized_input.items() if key in allowed}), "result": _json(result)}
    json_path, md_path = root / "report.json", root / "report.md"
    json_path.write_text(json.dumps(payload, allow_nan=False, sort_keys=True, indent=2) + "\n", encoding="utf-8")
    md_path.write_text(markdown(result), encoding="utf-8")
    return json_path, md_path
