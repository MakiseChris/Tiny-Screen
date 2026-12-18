#!/usr/bin/env python3
"""
TinyScreen CLI Notifier (Python 3 · Stdlib Only, Zero Dependencies)

Usage:
  python3 notify_glance.py working --agent codex --task "重构登录模块"
  python3 notify_glance.py your_turn --agent antigravity --task "TinyScreen"
  python3 notify_glance.py error --agent codex --task "npm test 失败"
  python3 notify_glance.py idle
  python3 notify_glance.py --demo [--interval 3.5] [--loop]
  python3 notify_glance.py --codex-hook         (reads Codex hooks.json JSON from stdin)
  python3 notify_glance.py --antigravity-hook   (reads Antigravity hooks.json JSON from stdin)
  python3 notify_glance.py '{"type":"agent-turn-complete",...}'  (auto-detected Codex notify hook)
"""

from __future__ import annotations

import argparse
import json
import ntpath
import os
import re
import sys
import threading
import time
OBSERVED_AT = int(time.time() * 1000)
import urllib.error
import urllib.request
from typing import Any

def has_options(args):
    questions = args.get("questions")
    return any(q.get("options") or q.get("choices") for q in
               [args] + (questions if isinstance(questions, list) else []) if isinstance(q, dict))


DEFAULT_URL = os.environ.get("GLANCE_URL", "http://127.0.0.1:8765")
VALID_STATES = {"idle", "working", "your_turn", "done", "approval", "error"}

DEMO_SEQUENCE = [
    {"agent": "codex", "state": "working", "task": "运行: npm test -- auth.spec.ts"},
    {"agent": "codex", "state": "your_turn", "reason": "approval", "task": "等待审批: npm install express"},
    {"agent": "codex", "state": "your_turn", "reason": "done", "task": "assignee-selection"},
    {"agent": "antigravity", "state": "working", "task": "[2/4] 优化 WebSocket 心跳与底栏滚动"},
    {"agent": "antigravity", "state": "your_turn", "reason": "approval", "task": "等待你的选择"},
    {"agent": "antigravity", "state": "your_turn", "reason": "done", "task": "任务已完成"},
    {"agent": "codex", "state": "error", "task": "npm test 失败：auth.spec.ts (2 failed)"},
    {"agent": "", "state": "idle", "task": ""},
]


def clean_text(text: Any, max_len: int = 72) -> str:
    s = " ".join(str(text or "").split()).strip()
    if len(s) <= max_len:
        return s
    return s[: max(1, max_len - 1)].rstrip() + "…"


def project_name_from_path(dir_path: Any) -> str:
    if not isinstance(dir_path, str) or not dir_path.strip():
        return ""
    cleaned = dir_path.strip().rstrip("/\\")
    base = cleaned.replace("\\", "/").rsplit("/", 1)[-1]
    return "" if base.lower() == "tinyscreen" else base


def post_status(base_url: str, payload: dict[str, Any], timeout: float = 2.0) -> dict[str, Any]:
    url = base_url if base_url.endswith("/api/status") else f"{base_url.rstrip('/')}/api/status"
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        headers={"Content-Type": "application/json; charset=utf-8"},
        method="POST",
    )
    # Bypass system HTTP_PROXY/HTTPS_PROXY so local/LAN requests never route through VPN/Clash proxies
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with opener.open(req, timeout=timeout) as resp:
        raw = resp.read().decode("utf-8", errors="replace")
        return json.loads(raw) if raw else {"ok": True}


def try_parse_json(raw: str) -> dict[str, Any] | None:
    stripped = raw.strip()
    if not (stripped.startswith("{") and stripped.endswith("}")):
        return None
    try:
        parsed = json.loads(stripped)
        return parsed if isinstance(parsed, dict) else None
    except json.JSONDecodeError:
        return None


def map_codex_notify_payload(obj: dict[str, Any]) -> dict[str, str]:
    event_type = str(obj.get("type") or obj.get("event") or "agent-turn-complete").lower()
    state = "your_turn"
    if "error" in event_type or "fail" in event_type:
        state = "error"
    elif "start" in event_type or "work" in event_type or "run" in event_type:
        state = "working"
    elif "idle" in event_type:
        state = "idle"

    project = project_name_from_path(obj.get("cwd"))
    inputs = obj.get("input-messages") or obj.get("input_messages") or []
    last_input = clean_text(inputs[-1], 44) if isinstance(inputs, list) and inputs else ""
    err_msg = clean_text(obj.get("error") or obj.get("message") or "", 80)

    if state == "error" and err_msg:
        task = f"{project} · {err_msg}" if project else err_msg
    elif project and last_input:
        task = f"{project} · {last_input}"
    else:
        task = project or last_input or "Codex turn complete"

    return {"agent": "codex", "state": state, "task": task}


def first_text(*values: Any) -> str:
    return next((v.strip() for v in values if isinstance(v, str) and v.strip()), "")


def step_label(label: str, target: str) -> str:
    return clean_text(f"{label}: {target}" if target else label, 64)


def has_error(value: Any) -> bool:
    return bool(value.strip() if isinstance(value, str) else value)


def codex_tool_step(name: str, args: dict, raw_input: Any) -> tuple[str, str]:
    command = first_text(args.get("command"), args.get("cmd"), args.get("CommandLine"))
    path = first_text(args.get("file_path"), args.get("path"), args.get("Path"))
    filename = ntpath.basename(path.rstrip("/\\"))
    query = first_text(args.get("pattern"), args.get("query"), args.get("url"))
    tool = name.lower()
    if tool in {"bash", "shell", "exec_command", "run_command", "powershell", "shell_command"}:
        return command or name, step_label("运行", command)
    if tool in {"edit", "write", "apply_patch", "edit_file", "write_file"}:
        patch = first_text(args.get("patch"), args.get("input"), args.get("command"), raw_input)
        match = re.search(r"^\*\*\* (?:Add|Update|Delete) File: (.+)", patch, re.MULTILINE)
        if not filename and match:
            filename = ntpath.basename(match[1].strip())
        return filename or name, step_label("修改", filename) if filename else "修改代码"
    if tool in {"read", "grep", "glob", "read_file", "search"}:
        return query or filename or name, step_label("检索", query or filename)
    target = command or path or query
    return target or name, step_label(name or "Codex", target)


def map_codex_hook_payload(obj: dict[str, Any], alert_on_permission: bool = False) -> dict[str, str] | None:
    event = obj.get("hook_event_name") or obj.get("hookEventName")
    project = project_name_from_path(obj.get("cwd"))

    if event == "UserPromptSubmit":
        prompt = clean_text(obj.get("prompt"), 44)
        task = " · ".join(filter(None, (project, prompt))) or "Codex"
        return {"agent": "codex", "state": "working", "task": task}
    if event == "Stop":
        error = obj.get("error")
        if isinstance(error, dict) and error:
            error = error.get("message") or obj.get("reason") or "Codex error"
        detail = clean_text(error, 80)
        if detail:
            task = " · ".join(filter(None, (project, detail)))
            return {"agent": "codex", "state": "error", "task": task}
        task = project or clean_text(obj.get("last_assistant_message")) or "Codex turn complete"
        return {"agent": "codex", "state": "your_turn", "reason": "done", "task": task}
    if event in ("PermissionRequest", "PreToolUse", "PostToolUse"):
        name = first_text(obj.get("tool_name"))
        raw_input = obj.get("tool_input")
        args = raw_input if isinstance(raw_input, dict) else {}
        state = "working"
        reason = ""
        if event == "PermissionRequest":
            target = first_text(args.get("command"), args.get("cmd"), args.get("CommandLine"),
                                args.get("file_path"), args.get("path"), args.get("Path"),
                                args.get("query"), args.get("url"), name)
            if alert_on_permission:
                state = "your_turn"
                reason = "approval"
                detail = step_label("等待审批", target) if target else "等待权限审批"
            else:
                state = "working"
                detail = step_label("审批检查", target) if target else "审批检查中"
        elif event == "PreToolUse" and name.lower().split("__")[-1] in ("request_user_input", "request_user_input_async", "ask_user_question"):
            state = "your_turn"
            reason = "approval"
            detail = "等待你的选择" if has_options(args) else "等待你的回复"
        else:
            target, detail = codex_tool_step(name, args, raw_input)
            if event == "PostToolUse":
                detail = step_label("失败" if has_error(obj.get("error")) else "完成", target)
        task = " · ".join(filter(None, (project, detail)))
        payload = {"agent": "codex", "state": state, "task": task}
        if reason:
            payload["reason"] = reason
        return payload
    if event in ("Interrupt", "SessionEnd"):
        return {"agent": "codex", "state": "idle", "task": ""}
    return None


def run_hook(url: str, timeout: float, codex: bool, alert_on_permission: bool = False) -> None:
    reply = b"{}\n"

    def notify() -> None:
        nonlocal reply
        try:
            if sys.stdin.isatty():
                return
            # An unbuffered reader avoids holding stdin's buffer lock at shutdown.
            with open(sys.stdin.fileno(), "rb", buffering=0, closefd=False) as stream:
                raw = stream.read()
            obj = try_parse_json(raw.decode("utf-8-sig")) or {}
            if codex:
                payload = map_codex_hook_payload(obj, alert_on_permission=alert_on_permission)
            else:
                if obj.get("hookEventName") in ("PreToolUse", "Stop"):
                    reply = b'{"decision":"allow"}\n'
                _, payload = map_antigravity_hook_payload(obj)
            if payload and (obj.get("hook_event_name") or obj.get("hookEventName")):
                call = obj.get("toolCall") or {}
                args = obj.get("tool_input") if codex else call.get("args")
                args = args if isinstance(args, dict) else {}
                response = obj.get("tool_response")
                payload.update({
                    "sessionId": obj.get("session_id") if codex else obj.get("conversationId"),
                    "turnId": obj.get("turn_id"),
                    "event": obj.get("hook_event_name") or obj.get("hookEventName"),
                    "toolId": obj.get("tool_use_id") if codex else call.get("id"),
                    "tool": obj.get("tool_name") if codex else call.get("name"),
                    "hasOptions": has_options(args),
                    "command": first_text(args.get("command"), args.get("cmd"), args.get("CommandLine"))[:512],
                    "project": project_name_from_path(obj.get("cwd") or (obj.get("workspacePaths") or [""])[0]),
                    "failed": has_error(obj.get("error")) or bool(isinstance(response, dict) and response.get("exit_code")),
                    "transcript": obj.get("transcript_path") if codex else obj.get("transcriptPath"),
                    "observedAt": OBSERVED_AT,
                })
                post_status(url, payload, timeout)
        except Exception:
            pass  # A notification failure must allow the Codex turn to continue.

    # urllib's socket timeout alone cannot bound DNS or a slowly streaming response.
    worker = threading.Thread(target=notify, daemon=True)
    worker.start()
    worker.join(timeout)
    sys.stdout.buffer.write(reply)


def current_step(steps: Any) -> str:
    if not isinstance(steps, list):
        return ""
    statuses = [step.get("status") if isinstance(step, dict) else None for step in steps]
    if "in_progress" in statuses:
        i = statuses.index("in_progress")
    elif "done" in statuses:
        i = len(steps) - 1 - statuses[::-1].index("done")
    elif "pending" in statuses:
        i = statuses.index("pending")
    else:
        return ""
    title = first_text(steps[i].get("title"))
    return clean_text(f"[{i + 1}/{len(steps)}] {title}", 64)


def antigravity_step(name: str, args: dict, failed: bool) -> str:
    if name == "run_command":
        return step_label("命令异常" if failed else "运行", first_text(args.get("toolSummary"), args.get("CommandLine")))
    if name in ("edit_file", "write_file"):
        return step_label("编辑", ntpath.basename(first_text(args.get("Path")).rstrip("/\\")))
    if name == "search_web":
        return step_label("搜索", first_text(args.get("query")))
    if name == "invoke_subagent":
        return step_label("子代理", first_text(args.get("Role")))
    if name == "run_workflow":
        return step_label("工作流", first_text(args.get("Description")))
    return clean_text(name or "Antigravity", 64)


def map_antigravity_hook_payload(obj: dict[str, Any]) -> tuple[str, dict[str, str]]:
    event_name = str(obj.get("hookEventName") or "")
    workspace_paths = obj.get("workspacePaths")
    cwd = obj.get("cwd") or (workspace_paths[0] if isinstance(workspace_paths, list) and workspace_paths else "")
    project = project_name_from_path(cwd)
    prompt = clean_text(obj.get("lastUserInput") or "", 44)
    term_reason = str(obj.get("terminationReason") or "").upper()
    error = obj.get("error")
    error_text = clean_text(first_text(error.get("message") if isinstance(error, dict) else error), 90)
    tool_call = obj.get("toolCall") if isinstance(obj.get("toolCall"), dict) else {}
    tool_name = first_text(tool_call.get("name"))

    state = "working"
    reason = ""
    task = f"{project} · {prompt}" if (project and prompt) else (project or prompt or "Antigravity")

    if event_name == "Stop":
        if term_reason == "ERROR" or has_error(error):
            state = "error"
            task = error_text or (f"{project} · 执行中断" if project else "Antigravity 执行出错")
        elif term_reason == "USER_CANCELED":
            state = "idle"
            task = ""
        else:
            state = "your_turn"
            reason = "done"
    elif event_name in ("PreToolUse", "PostToolUse"):
        args = tool_call.get("args") if isinstance(tool_call.get("args"), dict) else {}
        detail = antigravity_step(tool_name, args, has_error(obj.get("error")))
        if event_name == "PreToolUse":
            if tool_name.lower() == "ask_question":
                state = "your_turn"
                reason = "approval"
                detail = "等待你的选择" if has_options(args) else "等待你的回复"
            elif tool_name == "update_focus":
                detail = clean_text(args.get("focus"), 64) or tool_name
            elif tool_name == "update_steps":
                detail = current_step(args.get("steps")) or tool_name
        task = " · ".join(filter(None, (project, detail)))

    payload = {
        "agent": "antigravity",
        "state": state,
        "task": task,
    }
    if reason:
        payload["reason"] = reason
    return event_name, payload


def run_demo(url: str, interval: float, loop: bool, timeout: float) -> None:
    print(f"TinyScreen 演示模式已启动 -> {url}（间隔 {interval}s）")
    print("按 Ctrl+C 随时停止。\n")
    try:
        while True:
            for item in DEMO_SEQUENCE:
                label = f"{item['agent'].upper()} / {item['state']}" if item["agent"] else item["state"]
                print(f"-> [{label}] {item['task'] or '(空闲)'}")
                try:
                    post_status(url, item, timeout=timeout)
                except Exception as exc:  # noqa: BLE001
                    print(f"发送失败：{exc}", file=sys.stderr)
                    print("请确认 TinyScreen 服务已启动（npm start）。", file=sys.stderr)
                    sys.exit(1)
                time.sleep(interval)
            if not loop:
                break
        print("\n演示完成！")
    except KeyboardInterrupt:
        print("\n演示已停止。")


def main() -> None:
    raw_argv = sys.argv[1:]

    # Fast-path auto-detection for Codex CLI `notify` hook JSON passed as final arg
    for arg in raw_argv:
        codex_obj = try_parse_json(arg)
        if codex_obj is not None:
            payload = map_codex_notify_payload(codex_obj)
            payload.update(sessionId=codex_obj.get("thread-id") or codex_obj.get("thread_id"),
                           turnId=codex_obj.get("turn-id") or codex_obj.get("turn_id"),
                           event="Notify", observedAt=OBSERVED_AT)
            try:
                post_status(DEFAULT_URL, payload, timeout=1.5)
            except Exception:  # noqa: BLE001
                pass  # Fail-open: never disrupt Codex CLI
            return

    parser = argparse.ArgumentParser(
        description="TinyScreen AI Agent 状态通知脚本（支持手动触发、演示模式、Codex & Antigravity 钩子）"
    )
    parser.add_argument("state", nargs="?", help="状态: idle | working | your_turn | error")
    parser.add_argument("-a", "--agent", default="", help="Agent 名称: codex | antigravity")
    parser.add_argument("-s", "--state", dest="state_flag", default="", help="状态（可选参数形式）")
    parser.add_argument("-r", "--reason", default="", help="your_turn 细分类别: done | approval")
    parser.add_argument("-t", "--task", "-m", "--message", default="", help="当前任务名或错误信息")
    parser.add_argument("-u", "--url", default=DEFAULT_URL, help=f"看板地址（默认 {DEFAULT_URL}）")
    parser.add_argument("--timeout", type=float, default=2.0, help="请求超时时间（秒，默认 2.0）")
    parser.add_argument("-q", "--silent", action="store_true", help="静默模式，服务端未启动时也返回 0")
    parser.add_argument("--demo", action="store_true", help="轮播演示所有状态与双 Agent 配色")
    parser.add_argument("--interval", type=float, default=3.5, help="演示模式切换间隔（秒，默认 3.5）")
    parser.add_argument("--loop", action="store_true", help="演示模式无限循环")
    parser.add_argument("--codex-hook", action="store_true", help="作为 Codex hooks.json 钩子从 stdin 读取事件")
    parser.add_argument("--alert-on-permission", action="store_true", help="手动审批模式：让 PermissionRequest 切亮橙 your_turn（自动审批模式下不要开启）")
    parser.add_argument("--antigravity-hook", action="store_true", help="作为 Antigravity hooks.json 钩子从 stdin 读取事件")

    args = parser.parse_args(raw_argv)

    if args.codex_hook or args.antigravity_hook:
        run_hook(args.url, min(1.1, args.timeout), args.codex_hook, args.alert_on_permission)
        return

    if args.demo:
        run_demo(args.url, args.interval, args.loop, args.timeout)
        return

    raw_state = (args.state_flag or args.state or "").strip().lower().replace("-", "_").replace(" ", "_")
    if raw_state not in VALID_STATES:
        parser.print_help()
        sys.exit(0 if args.silent else 1)

    final_state = "your_turn" if raw_state in ("done", "approval") else raw_state
    final_reason = (args.reason or "").strip().lower() or (raw_state if raw_state in ("done", "approval") else "")

    payload: dict[str, str] = {
        "agent": args.agent or ("" if final_state == "idle" else "codex"),
        "state": final_state,
        "task": args.task,
    }
    if final_reason and final_state == "your_turn":
        payload["reason"] = final_reason

    try:
        post_status(args.url, payload, timeout=args.timeout)
        if not args.silent:
            tag = payload["agent"].upper() if payload["agent"] else "SYSTEM"
            suffix = f" — {payload['task']}" if payload["task"] else ""
            print(f"OK [{tag}] {payload['state']}{suffix}")
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        if not args.silent:
            print(f"TinyScreen 更新失败: {exc}", file=sys.stderr)
            sys.exit(1)


if __name__ == "__main__":
    main()
