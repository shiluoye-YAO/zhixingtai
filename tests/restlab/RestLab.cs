using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

class RestLab
{
    static List<string> calls = new List<string>();
    static JavaScriptSerializer ser = new JavaScriptSerializer();
    static int port;
    static string token;
    static int fail = 0;
    static object srvObj;
    static Type srvType;
    static string auditFile;

    static void Check(bool cond, string name, string detail)
    {
        if (!cond) fail++;
        Console.WriteLine((cond ? "PASS " : "FAIL ") + name + (string.IsNullOrEmpty(detail) ? "" : "  [" + detail + "]"));
    }

    static string FakeBridge(string tool, string argsJson)
    {
        calls.Add(tool + "|" + argsJson);
        if (tool == "__tools")
        {
            /* v5.87：页面层 __tools 返回的就是 32 个工具的原始 JSON 数组 */
            string[] names = { "get_today", "list_tasks", "plan_day", "list_notes", "list_habits", "week_overview", "get_stats", "create_task", "add_event", "update_task", "complete_task", "add_note", "check_habit", "add_money", "search", "get_task", "list_events", "delete_task", "delete_event", "update_note", "delete_note", "list_countdowns", "money_month", "uncheck_habit", "update_event", "create_habit", "update_habit", "delete_habit", "create_countdown", "update_countdown", "delete_countdown", "batch" };
            StringBuilder sbT = new StringBuilder("[");
            for (int i = 0; i < names.Length; i++)
            {
                if (i > 0) sbT.Append(",");
                sbT.Append("{\"name\":\"" + names[i] + "\",\"description\":\"d\",\"inputSchema\":{\"type\":\"object\"}}");
            }
            return sbT.Append("]").ToString();
        }
        if (tool == "get_today") return "{\"ok\":true,\"result\":{\"date\":\"2026-12-29\",\"counts\":{\"events\":1}}}";
        if (tool == "list_tasks") return "{\"ok\":true,\"result\":{\"total\":1,\"tasks\":[{\"id\":\"tk_demo\"}]}}";
        if (tool == "create_task")
        {
            if (argsJson.IndexOf("\"title\"") < 0) return "{\"ok\":false,\"error\":\"title 不能为空\"}";
            return "{\"ok\":true,\"result\":{\"id\":\"tk_new\",\"title\":\"写报告\"}}";
        }
        if (tool == "get_task")
        {
            if (argsJson.IndexOf("nope") >= 0) return "{\"ok\":false,\"error\":\"找不到任务：nope\"}";
            return "{\"ok\":true,\"result\":{\"id\":\"tk_demo\",\"title\":\"示例\"}}";
        }
        if (tool == "update_task") return "{\"ok\":true,\"result\":{\"id\":\"tk_demo\",\"due\":\"2027-01-02\"}}";
        if (tool == "complete_task") return "{\"ok\":true,\"result\":{\"id\":\"tk_demo\",\"status\":\"done\"}}";
        if (tool == "list_events") return "{\"ok\":true,\"result\":{\"from\":\"2026-12-29\",\"to\":\"2026-12-31\",\"total\":0,\"events\":[]}}";
        if (tool == "add_event") return "{\"ok\":true,\"result\":{\"id\":\"ev1\"}}";
        if (tool == "list_notes") return "{\"ok\":true,\"result\":{\"total\":0,\"notes\":[]}}";
        if (tool == "add_note") return "{\"ok\":true,\"result\":{\"id\":\"nt1\"}}";
        if (tool == "list_habits") return "{\"ok\":true,\"result\":{\"date\":\"2026-12-29\",\"habits\":[]}}";
        if (tool == "check_habit") return "{\"ok\":true,\"result\":{\"id\":\"hb_1\",\"checked\":true}}";
        if (tool == "add_money") return "{\"ok\":true,\"result\":{\"id\":\"m1\"}}";
        if (tool == "get_stats") return "{\"ok\":true,\"result\":{\"days\":7}}";
        if (tool == "search") return "{\"ok\":true,\"result\":{\"total\":0}}";
        if (tool == "plan_day") return "{\"ok\":true,\"result\":{\"items\":[]}}";
        if (tool == "week_overview") return "{\"ok\":true,\"result\":{\"days\":[]}}";
        if (tool == "delete_task") return argsJson.IndexOf("nope") >= 0 ? "{\"ok\":false,\"error\":\"找不到任务：nope\"}" : "{\"ok\":true,\"result\":{\"id\":\"tk_demo\",\"deleted\":true}}";
        if (tool == "delete_event") return "{\"ok\":true,\"result\":{\"id\":\"ev1\",\"deleted\":true}}";
        if (tool == "update_note") return "{\"ok\":true,\"result\":{\"id\":\"nt1\",\"done\":true}}";
        if (tool == "delete_note") return "{\"ok\":true,\"result\":{\"id\":\"nt1\",\"deleted\":true}}";
        if (tool == "list_countdowns") return "{\"ok\":true,\"result\":{\"total\":0,\"countdowns\":[]}}";
        if (tool == "money_month") return "{\"ok\":true,\"result\":{\"month\":\"2026-12\",\"out\":0,\"in\":0}}";
        if (tool == "uncheck_habit") return "{\"ok\":true,\"result\":{\"id\":\"hb_1\",\"checked\":false}}";
        if (tool == "update_event") return argsJson.IndexOf("nope") >= 0 ? "{\"ok\":false,\"error\":\"找不到日程：nope\"}" : "{\"ok\":true,\"result\":{\"id\":\"ev1\",\"start\":\"15:00\"}}";
        if (tool == "create_habit") return argsJson.IndexOf("\"name\"") < 0 ? "{\"ok\":false,\"error\":\"name 不能为空\"}" : "{\"ok\":true,\"result\":{\"id\":\"hb_new\",\"name\":\"早起\"}}";
        if (tool == "update_habit") return "{\"ok\":true,\"result\":{\"id\":\"hb_1\",\"name\":\"早起\"}}";
        if (tool == "delete_habit") return "{\"ok\":true,\"result\":{\"id\":\"hb_1\",\"deleted\":true}}";
        if (tool == "create_countdown") return argsJson.IndexOf("\"title\"") < 0 ? "{\"ok\":false,\"error\":\"title 不能为空\"}" : "{\"ok\":true,\"result\":{\"id\":\"cd_new\",\"title\":\"期末\"}}";
        if (tool == "update_countdown") return "{\"ok\":true,\"result\":{\"id\":\"cd_1\",\"date\":\"2027-01-12\"}}";
        if (tool == "delete_countdown") return "{\"ok\":true,\"result\":{\"id\":\"cd_1\",\"deleted\":true}}";
        if (tool == "batch") return argsJson.IndexOf("badres") >= 0 ? "{\"ok\":false,\"error\":\"resource 只能是 tasks / events / notes / habits / countdowns\"}" : "{\"ok\":true,\"result\":{\"resource\":\"tasks\",\"op\":\"complete\",\"total\":2,\"succeeded\":2,\"failed\":[]}}";
        return "{\"ok\":false,\"error\":\"未知工具\"}";
    }

    static string Req(string method, string path, string body, string hName, string hVal, out int status, out string meta)
    {
        HttpWebRequest r = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + path);
        r.Method = method;
        r.Proxy = null;
        r.Timeout = 8000;
        r.KeepAlive = false;
        if (hName != null) r.Headers.Add(hName, hVal);
        if (body != null)
        {
            byte[] b = Encoding.UTF8.GetBytes(body);
            r.ContentType = "application/json";
            r.ContentLength = b.Length;
            using (Stream s = r.GetRequestStream()) s.Write(b, 0, b.Length);
        }
        try
        {
            using (HttpWebResponse resp = (HttpWebResponse)r.GetResponse())
            {
                status = (int)resp.StatusCode;
                meta = "api=" + resp.Headers["X-Zxt-Api"] + ";ver=" + resp.Headers["X-Zxt-Version"] + ";acao=" + resp.Headers["Access-Control-Allow-Origin"] + ";ct=" + resp.ContentType;
                using (Stream s = resp.GetResponseStream()) using (StreamReader sr = new StreamReader(s, Encoding.UTF8)) return sr.ReadToEnd();
            }
        }
        catch (WebException ex)
        {
            HttpWebResponse resp = ex.Response as HttpWebResponse;
            if (resp == null) { status = 0; meta = ""; return ex.Message; }
            using (resp)
            {
                status = (int)resp.StatusCode;
                meta = "ct=" + resp.ContentType;
                using (Stream s = resp.GetResponseStream()) using (StreamReader sr = new StreamReader(s, Encoding.UTF8)) return sr.ReadToEnd();
            }
        }
    }

    static string ArgsOf(string tool)
    {
        foreach (string c in calls)
        {
            if (c.StartsWith(tool + "|")) return c.Substring(tool.Length + 1);
        }
        return "";
    }

    /* v5.87：直接走 TCP 发一个只带 Content-Length 头的 POST（不发 body、发完半关闭写端），用来验 413 不会吊死 */
    static string RawPost(string pathAndQuery, int declaredLen, out string statusLine)
    {
        using (System.Net.Sockets.TcpClient c = new System.Net.Sockets.TcpClient())
        {
            c.Connect("127.0.0.1", port);
            using (System.Net.Sockets.NetworkStream ns = c.GetStream())
            {
                string head = "POST " + pathAndQuery + " HTTP/1.1\r\nHost: 127.0.0.1:" + port + "\r\nContent-Type: application/json\r\nContent-Length: " + declaredLen + "\r\nConnection: close\r\n\r\n";
                byte[] hb = Encoding.ASCII.GetBytes(head);
                ns.Write(hb, 0, hb.Length);
                ns.Flush();
                c.Client.Shutdown(System.Net.Sockets.SocketShutdown.Send);
                ns.ReadTimeout = 6000;
                byte[] buf = new byte[8192];
                StringBuilder sb = new StringBuilder();
                try
                {
                    int n;
                    while ((n = ns.Read(buf, 0, buf.Length)) > 0) sb.Append(Encoding.UTF8.GetString(buf, 0, n));
                }
                catch { }
                string all = sb.ToString();
                int idx = all.IndexOf("\r\n\r\n");
                statusLine = idx > 0 ? all.Substring(0, idx).Split('\n')[0].Trim() : all;
                return idx > 0 ? all.Substring(idx + 4) : "";
            }
        }
    }

    static Dictionary<string, object> Dict(string json)
    {
        return ser.Deserialize<Dictionary<string, object>>(json);
    }

    static void Run()
    {
        int st; string meta; string body;
        string T = "?t=" + token;

        body = Req("GET", "/api/today", null, null, null, out st, out meta);
        Check(st == 401 && body.IndexOf("\"ok\":false") >= 0, "无令牌 → 401 + ok:false", st + " " + body);

        body = Req("GET", "/api/today?t=wrong", null, null, null, out st, out meta);
        Check(st == 401, "错令牌 → 401", st.ToString());

        body = Req("GET", "/api" + T, null, null, null, out st, out meta);
        Dictionary<string, object> idx = Dict(body);
        System.Collections.ArrayList eps = idx["endpoints"] as System.Collections.ArrayList;
        Check(st == 200 && (string)idx["name"] == "zhixingtai-rest" && eps != null && eps.Count == 35, "GET /api 索引 35 个接口", st + " n=" + (eps == null ? -1 : eps.Count));
        Check(meta.IndexOf("api=1") >= 0 && meta.IndexOf("ver=5.94") >= 0 && meta.IndexOf("acao=*") >= 0, "响应头 X-Zxt-Api/Version/CORS", meta);

        body = Req("GET", "/api/today" + T, null, null, null, out st, out meta);
        Check(st == 200 && body == "{\"date\":\"2026-12-29\",\"counts\":{\"events\":1}}", "GET /api/today 原样返回数据", body);

        body = Req("GET", "/api/week" + T, null, null, null, out st, out meta);
        Check(st == 200 && body.IndexOf("days") >= 0, "GET /api/week", st + " " + body);

        calls.Clear();
        body = Req("GET", "/api/tasks?status=all&limit=5&course=%E6%95%B0%E6%8D%AE%E7%BB%93%E6%9E%84" + "&t=" + token, null, null, null, out st, out meta);
        Dictionary<string, object> a5 = Dict(ArgsOf("list_tasks"));
        Check(st == 200 && calls.Count == 1 && (string)a5["status"] == "all" && Convert.ToInt32(a5["limit"]) == 5 && (string)a5["course"] == "数据结构", "GET /api/tasks 查询参数（limit 数字、course 解码）", ArgsOf("list_tasks"));
        Check(!a5.ContainsKey("due_before"), "没传的查询参数不塞进 args", "");

        calls.Clear();
        body = Req("POST", "/api/tasks" + T, "{\"title\":\"写报告\",\"due\":\"2026-12-31\",\"est\":90}", null, null, out st, out meta);
        Dictionary<string, object> a6 = Dict(ArgsOf("create_task"));
        Check(st == 200 && body.IndexOf("tk_new") >= 0 && (string)a6["title"] == "写报告" && (string)a6["due"] == "2026-12-31", "POST /api/tasks 建任务", st + " " + body);

        body = Req("POST", "/api/tasks" + T, "{\"due\":\"2026-12-31\"}", null, null, out st, out meta);
        Check(st == 400 && body.IndexOf("title 不能为空") >= 0, "业务错误 → 400 + error", st + " " + body);

        body = Req("POST", "/api/tasks" + T, "{not json", null, null, out st, out meta);
        Check(st == 400 && body.IndexOf("不是合法的 JSON") >= 0, "坏 JSON → 400", st + " " + body);

        calls.Clear();
        body = Req("PATCH", "/api/tasks/tk_demo" + T, "{\"due\":\"2027-01-02\"}", null, null, out st, out meta);
        Dictionary<string, object> a9 = Dict(ArgsOf("update_task"));
        Check(st == 200 && calls.Count == 1 && (string)a9["id"] == "tk_demo" && (string)a9["due"] == "2027-01-02", "PATCH /api/tasks/{id} 合并 id", ArgsOf("update_task"));

        calls.Clear();
        body = Req("PUT", "/api/tasks/tk_demo" + T, "{\"status\":\"doing\"}", null, null, out st, out meta);
        Check(st == 200 && calls.Count == 1 && ArgsOf("update_task").IndexOf("\"id\":\"tk_demo\"") >= 0, "PUT /api/tasks/{id} 同 PATCH", ArgsOf("update_task"));

        body = Req("GET", "/api/tasks/nope" + T, null, null, null, out st, out meta);
        Check(st == 404 && body.IndexOf("找不到任务") >= 0, "找不到任务 → 404", st + " " + body);

        body = Req("GET", "/api/tasks/tk_demo" + T, null, null, null, out st, out meta);
        Check(st == 200 && body.IndexOf("tk_demo") >= 0, "GET /api/tasks/{id}", st + " " + body);

        calls.Clear();
        body = Req("POST", "/api/tasks/tk_demo/complete" + T, null, null, null, out st, out meta);
        Check(st == 200 && calls.Count == 1 && ArgsOf("complete_task").IndexOf("\"id\":\"tk_demo\"") >= 0, "POST /api/tasks/{id}/complete", ArgsOf("complete_task"));

        calls.Clear();
        Req("GET", "/api/events?from=2026-12-29&to=2026-12-31" + "&t=" + token, null, null, null, out st, out meta);
        Dictionary<string, object> ev = Dict(ArgsOf("list_events"));
        Check(st == 200 && (string)ev["from"] == "2026-12-29" && (string)ev["to"] == "2026-12-31", "GET /api/events from/to", ArgsOf("list_events"));
        Req("GET", "/api/notes?include_done=true&limit=10" + "&t=" + token, null, null, null, out st, out meta);
        Dictionary<string, object> nt = Dict(ArgsOf("list_notes"));
        Check(st == 200 && (bool)nt["include_done"] == true && Convert.ToInt32(nt["limit"]) == 10, "GET /api/notes include_done 布尔化", ArgsOf("list_notes"));
        calls.Clear();
        body = Req("POST", "/api/habits/hb_1/check" + T, "{\"date\":\"2026-12-29\"}", null, null, out st, out meta);
        Dictionary<string, object> hb = Dict(ArgsOf("check_habit"));
        Check(st == 200 && (string)hb["id"] == "hb_1" && (string)hb["date"] == "2026-12-29", "POST /api/habits/{id}/check", ArgsOf("check_habit"));
        calls.Clear();
        body = Req("POST", "/api/money" + T, "{\"amount\":12.5,\"type\":\"out\"}", null, null, out st, out meta);
        Check(st == 200 && ArgsOf("add_money").IndexOf("12.5") >= 0, "POST /api/money", ArgsOf("add_money"));
        calls.Clear();
        body = Req("GET", "/api/stats?days=7" + "&t=" + token, null, null, null, out st, out meta);
        Check(st == 200 && Convert.ToInt32(Dict(ArgsOf("get_stats"))["days"]) == 7, "GET /api/stats days", ArgsOf("get_stats"));
        calls.Clear();
        body = Req("GET", "/api/search?q=%E4%BD%9C%E4%B8%9A&scope=task&limit=9" + "&t=" + token, null, null, null, out st, out meta);
        Dictionary<string, object> se = Dict(ArgsOf("search"));
        Check(st == 200 && (string)se["query"] == "作业" && (string)se["scope"] == "task" && Convert.ToInt32(se["limit"]) == 9, "GET /api/search q→query", ArgsOf("search"));
        calls.Clear();
        body = Req("GET", "/api/plan?horizon=3&max_minutes=240" + "&t=" + token, null, null, null, out st, out meta);
        Dictionary<string, object> pl = Dict(ArgsOf("plan_day"));
        Check(st == 200 && Convert.ToInt32(pl["horizon"]) == 3 && Convert.ToInt32(pl["max_minutes"]) == 240, "GET /api/plan horizon/max_minutes", ArgsOf("plan_day"));
        calls.Clear();
        body = Req("POST", "/api/events" + T, "{\"title\":\"组会\",\"date\":\"2026-12-30\",\"start\":\"14:00\",\"end\":\"16:00\"}", null, null, out st, out meta);
        Check(st == 200 && ArgsOf("add_event").IndexOf("组会") >= 0, "POST /api/events", ArgsOf("add_event"));
        calls.Clear();
        body = Req("POST", "/api/notes" + T, "{\"title\":\"问问老师\"}", null, null, out st, out meta);
        Check(st == 200 && ArgsOf("add_note").IndexOf("问问老师") >= 0, "POST /api/notes", ArgsOf("add_note"));

        /* v5.85 新接口 */
        calls.Clear();
        body = Req("DELETE", "/api/tasks/tk_demo" + T, null, null, null, out st, out meta);
        Check(st == 200 && calls.Count == 1 && ArgsOf("delete_task").IndexOf("\"id\":\"tk_demo\"") >= 0, "DELETE /api/tasks/{id}", ArgsOf("delete_task"));
        body = Req("DELETE", "/api/tasks/nope" + T, null, null, null, out st, out meta);
        Check(st == 404 && body.IndexOf("找不到任务") >= 0, "DELETE 不存在的任务 → 404", st + " " + body);
        calls.Clear();
        body = Req("DELETE", "/api/events/ev1" + T, null, null, null, out st, out meta);
        Check(st == 200 && calls.Count == 1 && ArgsOf("delete_event").IndexOf("\"id\":\"ev1\"") >= 0, "DELETE /api/events/{id}", ArgsOf("delete_event"));
        calls.Clear();
        body = Req("PATCH", "/api/notes/nt1" + T, "{\"done\":true,\"title\":\"还书\"}", null, null, out st, out meta);
        Dictionary<string, object> un = Dict(ArgsOf("update_note"));
        Check(st == 200 && (string)un["id"] == "nt1" && (bool)un["done"] == true && (string)un["title"] == "还书", "PATCH /api/notes/{id} 合并 id", ArgsOf("update_note"));
        calls.Clear();
        body = Req("DELETE", "/api/notes/nt1" + T, null, null, null, out st, out meta);
        Check(st == 200 && calls.Count == 1 && ArgsOf("delete_note").IndexOf("\"id\":\"nt1\"") >= 0, "DELETE /api/notes/{id}", ArgsOf("delete_note"));
        calls.Clear();
        body = Req("GET", "/api/countdowns" + T, null, null, null, out st, out meta);
        Check(st == 200 && calls.Count == 1 && calls[0].StartsWith("list_countdowns|"), "GET /api/countdowns", st + " " + body);
        calls.Clear();
        body = Req("GET", "/api/money?month=2026-11" + "&t=" + token, null, null, null, out st, out meta);
        Check(st == 200 && calls.Count == 1 && ArgsOf("money_month").IndexOf("2026-11") >= 0, "GET /api/money month", st + " calls=" + calls.Count + " " + (calls.Count > 0 ? calls[0] : "") + " " + body);
        calls.Clear();
        body = Req("POST", "/api/habits/hb_1/uncheck" + T, "{\"date\":\"2026-12-29\"}", null, null, out st, out meta);
        Dictionary<string, object> uh = Dict(ArgsOf("uncheck_habit"));
        Check(st == 200 && (string)uh["id"] == "hb_1" && (string)uh["date"] == "2026-12-29", "POST /api/habits/{id}/uncheck", ArgsOf("uncheck_habit"));
        body = Req("DELETE", "/api/today" + T, null, null, null, out st, out meta);
        Check(st == 405 && body.IndexOf("不支持") >= 0, "DELETE 打在不支持的方法上 → 405", st + " " + body);

        /* v5.86 新接口 */
        calls.Clear();
        body = Req("PATCH", "/api/events/ev1" + T, "{\"start\":\"15:00\",\"place\":\"2 教\"}", null, null, out st, out meta);
        Dictionary<string, object> ue = Dict(ArgsOf("update_event"));
        Check(st == 200 && calls.Count == 1 && (string)ue["id"] == "ev1" && (string)ue["start"] == "15:00" && (string)ue["place"] == "2 教", "PATCH /api/events/{id} 合并 id", ArgsOf("update_event"));
        body = Req("PATCH", "/api/events/nope" + T, "{\"start\":\"15:00\"}", null, null, out st, out meta);
        Check(st == 404 && body.IndexOf("找不到日程") >= 0, "PATCH 不存在的日程 → 404", st + " " + body);
        body = Req("PATCH", "/api/events" + T, "{\"start\":\"15:00\"}", null, null, out st, out meta);
        Check(st == 405 && body.IndexOf("不支持") >= 0, "PATCH /api/events（不带 id）→ 405", st + " " + body);

        calls.Clear();
        body = Req("POST", "/api/habits" + T, "{\"name\":\"早起\",\"target\":5}", null, null, out st, out meta);
        Dictionary<string, object> ch = Dict(ArgsOf("create_habit"));
        Check(st == 200 && calls.Count == 1 && (string)ch["name"] == "早起" && Convert.ToInt32(ch["target"]) == 5 && body.IndexOf("hb_new") >= 0, "POST /api/habits 建习惯", ArgsOf("create_habit"));
        body = Req("POST", "/api/habits" + T, "{\"icon\":\"x\"}", null, null, out st, out meta);
        Check(st == 400 && body.IndexOf("name 不能为空") >= 0, "POST /api/habits 业务错误 → 400", st + " " + body);
        calls.Clear();
        body = Req("PATCH", "/api/habits/hb_1" + T, "{\"target\":6}", null, null, out st, out meta);
        Dictionary<string, object> hu = Dict(ArgsOf("update_habit"));
        Check(st == 200 && calls.Count == 1 && (string)hu["id"] == "hb_1" && Convert.ToInt32(hu["target"]) == 6, "PATCH /api/habits/{id}", ArgsOf("update_habit"));
        calls.Clear();
        body = Req("DELETE", "/api/habits/hb_1" + T, null, null, null, out st, out meta);
        Check(st == 200 && calls.Count == 1 && ArgsOf("delete_habit").IndexOf("\"id\":\"hb_1\"") >= 0, "DELETE /api/habits/{id}", ArgsOf("delete_habit"));
        body = Req("GET", "/api/habits/hb_1" + T, null, null, null, out st, out meta);
        Check(st == 405 && body.IndexOf("不支持") >= 0, "GET /api/habits/{id} → 405", st + " " + body);

        calls.Clear();
        body = Req("POST", "/api/countdowns" + T, "{\"title\":\"期末\",\"date\":\"2027-01-10\",\"yearly\":false}", null, null, out st, out meta);
        Dictionary<string, object> cc = Dict(ArgsOf("create_countdown"));
        Check(st == 200 && calls.Count == 1 && (string)cc["title"] == "期末" && (string)cc["date"] == "2027-01-10" && (bool)cc["yearly"] == false, "POST /api/countdowns", ArgsOf("create_countdown"));
        body = Req("POST", "/api/countdowns" + T, "{\"date\":\"2027-01-10\"}", null, null, out st, out meta);
        Check(st == 400 && body.IndexOf("title 不能为空") >= 0, "POST /api/countdowns 业务错误 → 400", st + " " + body);
        calls.Clear();
        body = Req("PATCH", "/api/countdowns/cd_1" + T, "{\"date\":\"2027-01-12\"}", null, null, out st, out meta);
        Dictionary<string, object> cu = Dict(ArgsOf("update_countdown"));
        Check(st == 200 && calls.Count == 1 && (string)cu["id"] == "cd_1" && (string)cu["date"] == "2027-01-12", "PATCH /api/countdowns/{id}", ArgsOf("update_countdown"));
        calls.Clear();
        body = Req("DELETE", "/api/countdowns/cd_1" + T, null, null, null, out st, out meta);
        Check(st == 200 && calls.Count == 1 && ArgsOf("delete_countdown").IndexOf("\"id\":\"cd_1\"") >= 0, "DELETE /api/countdowns/{id}", ArgsOf("delete_countdown"));

        calls.Clear();
        body = Req("POST", "/api/batch" + T, "{\"resource\":\"tasks\",\"op\":\"complete\",\"ids\":[\"tk_demo\",\"tk_2\"]}", null, null, out st, out meta);
        Dictionary<string, object> ba = Dict(ArgsOf("batch"));
        Check(st == 200 && calls.Count == 1 && (string)ba["resource"] == "tasks" && (string)ba["op"] == "complete" && body.IndexOf("\"succeeded\":2") >= 0, "POST /api/batch 批量完成", st + " " + body);
        body = Req("POST", "/api/batch" + T, "{\"resource\":\"badres\",\"op\":\"delete\",\"ids\":[\"x\"]}", null, null, out st, out meta);
        Check(st == 400 && body.IndexOf("resource 只能是") >= 0, "POST /api/batch 未知资源 → 400", st + " " + body);
        body = Req("GET", "/api/batch" + T, null, null, null, out st, out meta);
        Check(st == 405, "GET /api/batch → 405", st.ToString());

        body = Req("GET", "/api/today", null, "Authorization", "Bearer " + token, out st, out meta);
        Check(st == 200, "Authorization: Bearer 鉴权", st.ToString());
        body = Req("GET", "/api/today", null, "X-Zxt-Token", token, out st, out meta);
        Check(st == 200, "X-Zxt-Token 头鉴权", st.ToString());

        body = Req("POST", "/api/today" + T, "{}", null, null, out st, out meta);
        Check(st == 405 && body.IndexOf("不支持") >= 0, "方法不对 → 405", st + " " + body);
        body = Req("GET", "/api/nothing" + T, null, null, null, out st, out meta);
        Check(st == 404 && body.IndexOf("没有这个接口") >= 0, "未知路径 → 404", st + " " + body);

        body = Req("GET", "/api/openapi.json" + T, null, null, null, out st, out meta);
        Dictionary<string, object> oa = Dict(body);
        Dictionary<string, object> paths = (Dictionary<string, object>)oa["paths"];
        Check(st == 200 && (string)oa["openapi"] == "3.0.3" && paths.ContainsKey("/tasks/{id}") && paths.ContainsKey("/today") && paths.ContainsKey("/countdowns") && paths.ContainsKey("/notes/{id}") && paths.ContainsKey("/batch") && paths.ContainsKey("/habits/{id}") && paths.ContainsKey("/countdowns/{id}") && paths.Count == 20, "GET /api/openapi.json 可解析（20 条路径）", "paths=" + (paths == null ? -1 : paths.Count));
        int opCount = 0;
        if (paths != null)
        {
            foreach (KeyValuePair<string, object> kv in paths)
            {
                Dictionary<string, object> item = kv.Value as Dictionary<string, object>;
                if (item == null) continue;
                foreach (string m in new string[] { "get", "post", "patch", "put", "delete" }) if (item.ContainsKey(m)) opCount++;
            }
        }
        Check(opCount == 33, "OpenAPI 33 个操作", "ops=" + opCount);
        Dictionary<string, object> evPath = (Dictionary<string, object>)((Dictionary<string, object>)paths["/events/{id}"])["patch"];
        Check(evPath != null && evPath.ContainsKey("summary"), "OpenAPI /events/{id} 带 patch 操作", "");

        PropertyInfo ro = srvType.GetProperty("McpReadOnly");
        ro.SetValue(srvObj, true, null);
        body = Req("POST", "/api/tasks" + T, "{\"title\":\"x\"}", null, null, out st, out meta);
        Check(st == 403 && body.IndexOf("只读模式") >= 0, "只读模式：POST → 403", st + " " + body);
        body = Req("GET", "/api/today" + T, null, null, null, out st, out meta);
        Check(st == 200, "只读模式：GET 仍可读", st.ToString());
        ro.SetValue(srvObj, false, null);
        body = Req("GET", "/api" + T, null, null, null, out st, out meta);
        Check(st == 200 && Dict(body).ContainsKey("readOnly") && (bool)Dict(body)["readOnly"] == false, "关闭只读模式后 readOnly=false", "");

        bool hasAudit = false;
        try { hasAudit = File.Exists(auditFile) && File.ReadAllText(auditFile, Encoding.UTF8).IndexOf("rest.get_today") >= 0; } catch { }
        Check(hasAudit, "REST 调用写入审计（rest.<工具名>）", auditFile);

        /* ==== v5.87：MCP 工具对齐 REST（32 个）+ 资源 7 + 提示词 5 ==== */
        calls.Clear();
        body = Req("POST", "/mcp?t=" + token, "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{\"protocolVersion\":\"2025-03-26\"}}", null, null, out st, out meta);
        Check(st == 200 && body.IndexOf("\"serverInfo\"") >= 0 && body.IndexOf("\"version\":\"5.94\"") >= 0 && body.IndexOf("\"protocolVersion\":\"2025-03-26\"") >= 0, "MCP initialize（版本 5.94，回显协议版本）", st + " " + body.Substring(0, Math.Min(160, body.Length)));

        body = Req("POST", "/mcp?t=" + token, "{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/list\"}", null, null, out st, out meta);
        Dictionary<string, object> tl = Dict(body);
        Dictionary<string, object> tlRes = (Dictionary<string, object>)tl["result"];
        System.Collections.ArrayList toolsArr = (System.Collections.ArrayList)tlRes["tools"];
        Check(st == 200 && toolsArr != null && toolsArr.Count == 32, "MCP tools/list 返回 32 个工具", st + " n=" + (toolsArr == null ? -1 : toolsArr.Count));
        bool all17 = true;
        foreach (string n in new string[] { "get_task", "list_events", "delete_task", "delete_event", "update_note", "delete_note", "list_countdowns", "money_month", "uncheck_habit", "update_event", "create_habit", "update_habit", "delete_habit", "create_countdown", "update_countdown", "delete_countdown", "batch" })
        {
            if (body.IndexOf("\"name\":\"" + n + "\"") < 0) all17 = false;
        }
        Check(all17, "17 个 REST 专用处理都出现在 MCP tools/list", "");

        body = Req("POST", "/mcp?t=" + token, "{\"jsonrpc\":\"2.0\",\"id\":3,\"method\":\"resources/list\"}", null, null, out st, out meta);
        Dictionary<string, object> rlRes = (Dictionary<string, object>)Dict(body)["result"];
        System.Collections.ArrayList resArr = (System.Collections.ArrayList)rlRes["resources"];
        Check(st == 200 && resArr != null && resArr.Count == 7 && body.IndexOf("zhixingtai://countdowns") >= 0 && body.IndexOf("zhixingtai://habits") >= 0 && body.IndexOf("zhixingtai://money") >= 0, "MCP resources/list 7 个资源（含倒数日/习惯/收支）", "n=" + (resArr == null ? -1 : resArr.Count));

        calls.Clear();
        body = Req("POST", "/mcp?t=" + token, "{\"jsonrpc\":\"2.0\",\"id\":4,\"method\":\"resources/read\",\"params\":{\"uri\":\"zhixingtai://countdowns\"}}", null, null, out st, out meta);
        Check(st == 200 && calls.Count == 1 && calls[0].StartsWith("list_countdowns|") && body.IndexOf("\"contents\"") >= 0, "MCP resources/read 倒数日 → list_countdowns", calls.Count > 0 ? calls[0] : body);
        calls.Clear();
        body = Req("POST", "/mcp?t=" + token, "{\"jsonrpc\":\"2.0\",\"id\":5,\"method\":\"resources/read\",\"params\":{\"uri\":\"zhixingtai://habits\"}}", null, null, out st, out meta);
        Check(st == 200 && calls.Count == 1 && calls[0].StartsWith("list_habits|"), "MCP resources/read 习惯 → list_habits", calls.Count > 0 ? calls[0] : body);
        calls.Clear();
        body = Req("POST", "/mcp?t=" + token, "{\"jsonrpc\":\"2.0\",\"id\":6,\"method\":\"resources/read\",\"params\":{\"uri\":\"zhixingtai://money\"}}", null, null, out st, out meta);
        Check(st == 200 && calls.Count == 1 && calls[0].StartsWith("money_month|") && body.IndexOf("2026-12") >= 0, "MCP resources/read 收支 → money_month", calls.Count > 0 ? calls[0] : body);
        body = Req("POST", "/mcp?t=" + token, "{\"jsonrpc\":\"2.0\",\"id\":7,\"method\":\"resources/read\",\"params\":{\"uri\":\"zhixingtai://nope\"}}", null, null, out st, out meta);
        Check(st == 200 && body.IndexOf("\"code\":-32602") >= 0 && body.IndexOf("不认识的资源") >= 0, "MCP resources/read 未知资源 → -32602", body);

        body = Req("POST", "/mcp?t=" + token, "{\"jsonrpc\":\"2.0\",\"id\":8,\"method\":\"prompts/list\"}", null, null, out st, out meta);
        Dictionary<string, object> plRes = (Dictionary<string, object>)Dict(body)["result"];
        System.Collections.ArrayList prArr = (System.Collections.ArrayList)plRes["prompts"];
        Check(st == 200 && prArr != null && prArr.Count == 5 && body.IndexOf("\"weekly_plan\"") >= 0 && body.IndexOf("\"exam_sprint\"") >= 0, "MCP prompts/list 5 个提示词（含周计划/考前冲刺）", "n=" + (prArr == null ? -1 : prArr.Count));
        body = Req("POST", "/mcp?t=" + token, "{\"jsonrpc\":\"2.0\",\"id\":9,\"method\":\"prompts/get\",\"params\":{\"name\":\"weekly_plan\"}}", null, null, out st, out meta);
        Check(st == 200 && body.IndexOf("\"description\":\"下周计划\"") >= 0 && body.IndexOf("list_countdowns") >= 0 && body.IndexOf("get_today") >= 0, "MCP prompts/get weekly_plan", body.Substring(0, Math.Min(200, body.Length)));
        body = Req("POST", "/mcp?t=" + token, "{\"jsonrpc\":\"2.0\",\"id\":10,\"method\":\"prompts/get\",\"params\":{\"name\":\"exam_sprint\"}}", null, null, out st, out meta);
        Check(st == 200 && body.IndexOf("\"description\":\"考前倒计时冲刺\"") >= 0 && body.IndexOf("list_countdowns") >= 0, "MCP prompts/get exam_sprint", body.Substring(0, Math.Min(200, body.Length)));
        body = Req("POST", "/mcp?t=" + token, "{\"jsonrpc\":\"2.0\",\"id\":11,\"method\":\"prompts/get\",\"params\":{\"name\":\"nope\"}}", null, null, out st, out meta);
        Check(st == 200 && body.IndexOf("\"code\":-32602") >= 0 && body.IndexOf("不认识的提示词") >= 0, "MCP prompts/get 未知提示词 → -32602", body);

        /* MCP 只读模式：覆盖新加进写工具名单的 13 个 */
        ro.SetValue(srvObj, true, null);
        body = Req("POST", "/mcp?t=" + token, "{\"jsonrpc\":\"2.0\",\"id\":12,\"method\":\"tools/call\",\"params\":{\"name\":\"delete_task\",\"arguments\":{\"id\":\"tk_demo\"}}}", null, null, out st, out meta);
        Check(st == 200 && body.IndexOf("\"isError\":true") >= 0 && body.IndexOf("只读模式") >= 0, "MCP 只读模式：delete_task 被拒", body);
        body = Req("POST", "/mcp?t=" + token, "{\"jsonrpc\":\"2.0\",\"id\":13,\"method\":\"tools/call\",\"params\":{\"name\":\"batch\",\"arguments\":{\"resource\":\"tasks\",\"op\":\"delete\",\"ids\":[\"tk_demo\"]}}}", null, null, out st, out meta);
        Check(st == 200 && body.IndexOf("\"isError\":true") >= 0 && body.IndexOf("只读模式") >= 0, "MCP 只读模式：batch 被拒", body);
        calls.Clear();
        body = Req("POST", "/mcp?t=" + token, "{\"jsonrpc\":\"2.0\",\"id\":14,\"method\":\"tools/call\",\"params\":{\"name\":\"money_month\",\"arguments\":{\"month\":\"2026-11\"}}}", null, null, out st, out meta);
        Check(st == 200 && body.IndexOf("\"isError\":false") >= 0 && calls.Count == 1 && ArgsOf("money_month").IndexOf("2026-11") >= 0, "MCP 只读模式：money_month 这类只读工具照常可用", calls.Count > 0 ? calls[0] : body);
        ro.SetValue(srvObj, false, null);

        calls.Clear();
        body = Req("POST", "/mcp?t=" + token, "{\"jsonrpc\":\"2.0\",\"id\":15,\"method\":\"tools/call\",\"params\":{\"name\":\"delete_task\",\"arguments\":{\"id\":\"tk_demo\"}}}", null, null, out st, out meta);
        Check(st == 200 && body.IndexOf("\"isError\":false") >= 0 && calls.Count == 1 && calls[0].StartsWith("delete_task|"), "MCP tools/call delete_task 正常落到页面层", calls.Count > 0 ? calls[0] : body);
        calls.Clear();
        body = Req("POST", "/mcp?t=" + token, "{\"jsonrpc\":\"2.0\",\"id\":16,\"method\":\"tools/call\",\"params\":{\"name\":\"get_task\",\"arguments\":{\"id\":\"nope\"}}}", null, null, out st, out meta);
        Check(st == 200 && body.IndexOf("\"isError\":true") >= 0 && body.IndexOf("找不到任务") >= 0, "MCP tools/call 页面层业务错误 → isError + 原因", body);

        /* ==== v5.87：请求体 4 MB 上限 → 413 ==== */
        string statusLine;
        string raw = RawPost("/api/tasks?t=" + token, 4194305, out statusLine);
        Check(statusLine.IndexOf("413") >= 0 && raw.IndexOf("请求体太大") >= 0 && raw.IndexOf("\"ok\":false") >= 0, "POST /api/* 超过 4 MB → 413 + ok:false", statusLine + " " + raw);
        raw = RawPost("/mcp?t=" + token, 4194305, out statusLine);
        Check(statusLine.IndexOf("413") >= 0 && raw.IndexOf("请求体太大") >= 0 && raw.IndexOf("\"jsonrpc\":\"2.0\"") >= 0, "POST /mcp 超过 4 MB → 413 + JSON-RPC error", statusLine + " " + raw);
        raw = RawPost("/api/today?t=" + token, 100000000, out statusLine);
        Check(statusLine.IndexOf("413") >= 0, "Content-Length 超大（100 MB）也直接 413，不分配缓冲", statusLine);
        raw = RawPost("/api/today?t=" + token, 4194304, out statusLine);
        Check(statusLine.IndexOf("413") < 0, "恰好 4 MB（上限值）不触发 413", statusLine);

        /* ==== v5.89：写接口限流（令牌桶：短时 120 次、每秒补 40 次；只限写，不限读） ==== */
        body = Req("GET", "/api" + T, null, null, null, out st, out meta);
        Dictionary<string, object> idx2 = Dict(body);
        Dictionary<string, object> rl = idx2.ContainsKey("rateLimit") ? (Dictionary<string, object>)idx2["rateLimit"] : null;
        Check(st == 200 && rl != null && Convert.ToInt32(rl["writesPerSecond"]) == 40 && Convert.ToInt32(rl["writeBurst"]) == 120 && Convert.ToString(rl["scope"]).IndexOf("读接口不限") >= 0, "GET /api 暴露 rateLimit（每秒 40、突发 120、读不限）", rl == null ? "no rateLimit" : ("perSec=" + rl["writesPerSecond"] + " burst=" + rl["writeBurst"]));

        FieldInfo tokField = srvType.GetField("writeTokens", BindingFlags.Instance | BindingFlags.NonPublic);
        FieldInfo atField = srvType.GetField("writeRateAt", BindingFlags.Instance | BindingFlags.NonPublic);
        Check(tokField != null && atField != null, "限流字段可反射（测试用）", "");
        tokField.SetValue(srvObj, (double)0.0);
        atField.SetValue(srvObj, DateTime.UtcNow);
        calls.Clear();
        body = Req("POST", "/api/tasks" + T, "{\"title\":\"限流测试\"}", null, null, out st, out meta);
        Check(st == 429 && body.IndexOf("\"ok\":false") >= 0 && body.IndexOf("太频繁") >= 0 && body.IndexOf("\"retryAfter\":1") >= 0 && calls.Count == 0, "写接口令牌用光 → 429 + ok:false + retryAfter，不落到页面层", st + " " + body);
        body = Req("GET", "/api/today" + T, null, null, null, out st, out meta);
        Check(st == 200, "被限流时 GET 读接口照常 200", st.ToString());
        calls.Clear();
        body = Req("POST", "/mcp?t=" + token, "{\"jsonrpc\":\"2.0\",\"id\":90,\"method\":\"tools/call\",\"params\":{\"name\":\"create_task\",\"arguments\":{\"title\":\"x\"}}}", null, null, out st, out meta);
        Check(st == 200 && body.IndexOf("\"isError\":true") >= 0 && body.IndexOf("太频繁") >= 0 && calls.Count == 0, "MCP 写工具同样被限流（isError + 不落到页面层）", body);
        calls.Clear();
        body = Req("POST", "/mcp?t=" + token, "{\"jsonrpc\":\"2.0\",\"id\":91,\"method\":\"tools/call\",\"params\":{\"name\":\"get_today\",\"arguments\":{}}}", null, null, out st, out meta);
        Check(st == 200 && body.IndexOf("\"isError\":false") >= 0 && calls.Count == 1 && calls[0].StartsWith("get_today|"), "被限流时 MCP 读工具照常可用", body.Substring(0, Math.Min(140, body.Length)));
        System.Threading.Thread.Sleep(1100);
        calls.Clear();
        body = Req("POST", "/api/tasks" + T, "{\"title\":\"限流恢复\"}", null, null, out st, out meta);
        Check(st == 200 && calls.Count == 1 && body.IndexOf("tk_new") >= 0, "过 1 秒多令牌补回来，写接口恢复 200", st + " " + body);

        /* ==== v5.89：换一个令牌（RotateToken） ==== */
        string dataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Zhixingtai");
        string tokenFilePath = Path.Combine(dataDir, "mcp-token.txt");
        string rotUrlFile = Path.Combine(dataDir, "mcp-url.txt");
        string oldToken = token;
        string newToken = (string)srvType.GetMethod("RotateToken").Invoke(srvObj, null);
        token = newToken;
        Check(newToken != null && newToken.Length == 48 && newToken != oldToken, "RotateToken 生成新令牌（48 位十六进制）", "len=" + (newToken == null ? -1 : newToken.Length));
        string savedTok = "";
        try { savedTok = File.ReadAllText(tokenFilePath, Encoding.UTF8).Trim(); } catch { }
        Check(savedTok == newToken, "mcp-token.txt 已写入新令牌", savedTok == newToken ? "ok" : savedTok);
        string urlNow = "";
        try { urlNow = File.ReadAllText(rotUrlFile, Encoding.UTF8); } catch { }
        Check(urlNow.IndexOf("?t=" + newToken) >= 0, "mcp-url.txt 已刷新成新地址", urlNow);
        string propUrl = (string)srvType.GetProperty("McpUrl").GetValue(srvObj, null);
        Check(propUrl.IndexOf("?t=" + newToken) >= 0, "McpUrl 属性同步新令牌", propUrl);
        body = Req("GET", "/api/today?t=" + oldToken, null, null, null, out st, out meta);
        Check(st == 401, "旧令牌立刻失效 → 401", st.ToString());
        body = Req("GET", "/api/today?t=" + newToken, null, null, null, out st, out meta);
        Check(st == 200, "新令牌可访问 → 200", st.ToString());
        body = Req("POST", "/mcp?t=" + oldToken, "{\"jsonrpc\":\"2.0\",\"id\":92,\"method\":\"ping\"}", null, null, out st, out meta);
        Check(st == 401, "旧 MCP 地址同样 401", st.ToString());
        body = Req("POST", "/mcp?t=" + newToken, "{\"jsonrpc\":\"2.0\",\"id\":93,\"method\":\"initialize\"}", null, null, out st, out meta);
        Check(st == 200 && body.IndexOf("\"version\":\"5.94\"") >= 0, "新 MCP 地址可用（版本 5.94）", st + " " + body.Substring(0, Math.Min(120, body.Length)));
        TestUpdater();
        TestUpdaterRollback(srvType.Assembly.GetType("Zhixingtai.Updater"));
    }

    /* ==== v5.90：安装包检查更新 / 一键升级（本机 stub HTTP 服务，不走外网） ==== */
    class StubHttp
    {
        TcpListener listener;
        Thread thread;
        volatile bool stop;
        public int Port;
        public Dictionary<string, byte[]> Routes = new Dictionary<string, byte[]>();

        public void Start()
        {
            listener = new TcpListener(IPAddress.Loopback, 0);
            listener.Start();
            Port = ((IPEndPoint)listener.LocalEndpoint).Port;
            thread = new Thread(Loop);
            thread.IsBackground = true;
            thread.Start();
        }

        void Loop()
        {
            while (!stop)
            {
                TcpClient c;
                try { c = listener.AcceptTcpClient(); } catch { break; }
                try
                {
                    using (c)
                    using (NetworkStream ns = c.GetStream())
                    {
                        ns.ReadTimeout = 3000;
                        StringBuilder sb = new StringBuilder();
                        byte[] buf = new byte[4096];
                        while (true)
                        {
                            int n = ns.Read(buf, 0, buf.Length);
                            if (n <= 0) break;
                            sb.Append(Encoding.ASCII.GetString(buf, 0, n));
                            if (sb.ToString().IndexOf("\r\n\r\n") >= 0) break;
                            if (sb.Length > 65536) break;
                        }
                        string line = sb.ToString().Split('\n')[0].Trim();
                        string[] parts = line.Split(' ');
                        string path = (parts.Length > 1) ? parts[1].Split('?')[0] : "/";
                        byte[] body;
                        int code = Routes.TryGetValue(path, out body) ? 200 : 404;
                        if (body == null) body = Encoding.UTF8.GetBytes("{\"message\":\"Not Found\"}");
                        string ctype = path.EndsWith(".zip") ? "application/zip" : "application/json; charset=utf-8";
                        string head = "HTTP/1.1 " + code + (code == 200 ? " OK" : " Not Found") + "\r\nContent-Type: " + ctype + "\r\nContent-Length: " + body.Length + "\r\nConnection: close\r\n\r\n";
                        byte[] hb = Encoding.ASCII.GetBytes(head);
                        ns.Write(hb, 0, hb.Length);
                        ns.Write(body, 0, body.Length);
                        ns.Flush();
                    }
                }
                catch { }
            }
        }

        public void Stop() { stop = true; try { listener.Stop(); } catch { } }
        public void PutJson(string path, string json) { Routes[path] = Encoding.UTF8.GetBytes(json); }
    }

    static byte[] MakeZip(string[] names, string[] contents)
    {
        using (MemoryStream ms = new MemoryStream())
        {
            using (ZipArchive za = new ZipArchive(ms, ZipArchiveMode.Create, true))
            {
                for (int i = 0; i < names.Length; i++)
                {
                    ZipArchiveEntry e = za.CreateEntry(names[i]);
                    using (Stream s = e.Open())
                    {
                        byte[] b = Encoding.UTF8.GetBytes(contents[i]);
                        s.Write(b, 0, b.Length);
                    }
                }
            }
            return ms.ToArray();
        }
    }

    static object CallStatic(Type t, string name, params object[] args)
    {
        MethodInfo m = t.GetMethod(name, BindingFlags.Public | BindingFlags.Static);
        return m.Invoke(null, args);
    }

    static object PropOf(object obj, string name)
    {
        return obj.GetType().GetProperty(name).GetValue(obj, null);
    }

    static void TestUpdater()
    {
        Type upd = srvType.Assembly.GetType("Zhixingtai.Updater");
        Check(upd != null, "Updater 类型存在（外壳 5.94）", "");
        if (upd == null) return;
        string curVer = (string)CallStatic(upd, "CurrentVersionText");
        Check(curVer == "5.94", "CurrentVersionText 读程序集版本 = 5.94", curVer);
        /* 更新测试夹具用「比当前程序集更高的版本」，以后 bump 版本不用再手改这里 */
        string[] cvp = curVer.Split('.');
        int cMajor = int.Parse(cvp[0]), cMinor = int.Parse(cvp[1]);
        string vGood = cMajor + "." + (cMinor + 1);
        string vNoAsset = cMajor + "." + (cMinor + 2);
        string vEvil = cMajor + "." + (cMinor + 3);
        string vFolder = cMajor + "." + (cMinor + 4);
        string vSlip = cMajor + "." + (cMinor + 5);
        string vNoExe = cMajor + "." + (cMinor + 6);
        string vCorrupt = cMajor + "." + (cMinor + 7);
        string vGone = cMajor + "." + (cMinor + 8);
        Check((int)CallStatic(upd, "CompareVersions", "5.91", "5.90") == 1, "版本比较 5.91 > 5.90", "");
        Check((int)CallStatic(upd, "CompareVersions", "5.90", "5.90") == 0, "版本比较 5.90 = 5.90", "");
        Check((int)CallStatic(upd, "CompareVersions", "5.90", "5.91") == -1, "版本比较 5.90 < 5.91", "");
        Check((int)CallStatic(upd, "CompareVersions", "v5.100", "v5.99") == 1, "版本按数字比（100 > 99）", "");
        Check((string)CallStatic(upd, "ParseVersionText", "v5.91-rc1") == "5.91", "ParseVersionText 支持 v 前缀与后缀", "");
        Check((string)CallStatic(upd, "ParseVersionText", "release-1.0") == "", "ParseVersionText 无数字返回空", "");

        string pad = new string('x', 300);
        byte[] goodZip = MakeZip(new string[] { "知行台.exe", "app/index.html", "app/js/app.js", "mcp-stdio.ps1" },
            new string[] { "EXE-" + vGood + "-" + pad, "<html>new</html>", "// app", "# stdio" });
        byte[] folderZip = MakeZip(new string[] { "zhixingtai-" + vFolder + "/知行台.exe", "zhixingtai-" + vFolder + "/app/index.html" },
            new string[] { "EXE-FOLDER-" + pad, "<html>folder</html>" });
        byte[] slipZip = MakeZip(new string[] { "知行台.exe", "app/index.html", "../evil.txt" },
            new string[] { "EXE-" + pad, "<html></html>", "evil" });
        byte[] noExeZip = MakeZip(new string[] { "readme.txt" }, new string[] { "readme" });

        StubHttp stub = new StubHttp();
        stub.Start();
        string oldApi = Environment.GetEnvironmentVariable("ZHIXINGTAI_UPDATE_API");
        try
        {
            string b = "http://127.0.0.1:" + stub.Port;
            stub.Routes["/good/asset.zip"] = goodZip;
            stub.Routes["/folder/asset.zip"] = folderZip;
            stub.Routes["/slip/asset.zip"] = slipZip;
            stub.Routes["/noexe/asset.zip"] = noExeZip;
            stub.Routes["/corrupt/asset.zip"] = Encoding.UTF8.GetBytes("this-is-not-a-zip-" + pad);
            stub.PutJson("/good/releases/latest", "{\"tag_name\":\"v" + vGood + "\",\"name\":\"知行台 v" + vGood + "\",\"body\":\"第一行\\n- 新功能\",\"published_at\":\"2026-12-29T08:00:00Z\",\"html_url\":\"https://github.com/shiluoye-YAO/zhixingtai/releases/tag/v" + vGood + "\",\"assets\":[{\"name\":\"notes.txt\",\"url\":\"" + b + "/good/notes.txt\",\"browser_download_url\":\"" + b + "/good/notes.txt\",\"size\":10},{\"name\":\"zhixingtai-" + vGood + "-win-x64.zip\",\"url\":\"" + b + "/good/assets/2\",\"browser_download_url\":\"" + b + "/good/asset.zip\",\"size\":" + goodZip.Length + "}]}");
            stub.PutJson("/old/releases/latest", "{\"tag_name\":\"v" + curVer + "\",\"name\":\"v" + curVer + "\",\"body\":\"\",\"assets\":[]}");
            stub.PutJson("/noasset/releases/latest", "{\"tag_name\":\"v" + vNoAsset + "\",\"name\":\"v" + vNoAsset + "\",\"body\":\"\",\"assets\":[]}");
            stub.PutJson("/evil/releases/latest", "{\"tag_name\":\"v" + vEvil + "\",\"name\":\"v" + vEvil + "\",\"body\":\"\",\"assets\":[{\"name\":\"z-" + vEvil + ".zip\",\"url\":\"https://example.com/a\",\"browser_download_url\":\"http://example.com/z-" + vEvil + ".zip\",\"size\":999}]}");
            stub.PutJson("/folder/releases/latest", "{\"tag_name\":\"v" + vFolder + "\",\"body\":\"\",\"assets\":[{\"name\":\"zhixingtai-" + vFolder + "-win-x64.zip\",\"url\":\"" + b + "/folder/assets/1\",\"browser_download_url\":\"" + b + "/folder/asset.zip\",\"size\":" + folderZip.Length + "}]}");
            stub.PutJson("/slip/releases/latest", "{\"tag_name\":\"v" + vSlip + "\",\"body\":\"\",\"assets\":[{\"name\":\"zhixingtai-" + vSlip + "-win-x64.zip\",\"url\":\"" + b + "/slip/assets/1\",\"browser_download_url\":\"" + b + "/slip/asset.zip\",\"size\":" + slipZip.Length + "}]}");
            stub.PutJson("/noexe/releases/latest", "{\"tag_name\":\"v" + vNoExe + "\",\"body\":\"\",\"assets\":[{\"name\":\"zhixingtai-" + vNoExe + "-win-x64.zip\",\"url\":\"" + b + "/noexe/assets/1\",\"browser_download_url\":\"" + b + "/noexe/asset.zip\",\"size\":" + noExeZip.Length + "}]}");
            stub.PutJson("/corrupt/releases/latest", "{\"tag_name\":\"v" + vCorrupt + "\",\"body\":\"\",\"assets\":[{\"name\":\"zhixingtai-" + vCorrupt + "-win-x64.zip\",\"url\":\"" + b + "/corrupt/assets/1\",\"browser_download_url\":\"" + b + "/corrupt/asset.zip\",\"size\":999}]}");
            /* v5.93：同一 Release 同时有 mac / linux zip 时，Windows 一键升级必须挑 Windows 包；只有 mac 包时宁可不给资产也不能给错 */
            stub.PutJson("/multi/releases/latest", "{\"tag_name\":\"v" + vGood + "\",\"body\":\"\",\"assets\":[{\"name\":\"Zhixingtai-" + vGood + ".0-mac-arm64.zip\",\"url\":\"" + b + "/good/assets/3\",\"browser_download_url\":\"" + b + "/good/mac.zip\",\"size\":888},{\"name\":\"Zhixingtai-" + vGood + ".0-linux-x64.tar.gz\",\"url\":\"" + b + "/good/assets/4\",\"browser_download_url\":\"" + b + "/good/linux.tgz\",\"size\":777},{\"name\":\"Zhixingtai-" + vGood + ".0-mac-x64.zip\",\"url\":\"" + b + "/good/assets/5\",\"browser_download_url\":\"" + b + "/good/mac2.zip\",\"size\":666},{\"name\":\"zhixingtai-" + vGood + "-win-x64.zip\",\"url\":\"" + b + "/good/assets/2\",\"browser_download_url\":\"" + b + "/good/asset.zip\",\"size\":" + goodZip.Length + "}]}");
            stub.PutJson("/maconly/releases/latest", "{\"tag_name\":\"v" + vGood + "\",\"body\":\"\",\"assets\":[{\"name\":\"Zhixingtai-" + vGood + ".0-mac-x64.zip\",\"url\":\"" + b + "/good/assets/5\",\"browser_download_url\":\"" + b + "/good/mac2.zip\",\"size\":666}]}");

            Environment.SetEnvironmentVariable("ZHIXINGTAI_UPDATE_API", b + "/multi");
            object infoMulti = CallStatic(upd, "Check");
            Check((string)PropOf(infoMulti, "assetName") == "zhixingtai-" + vGood + "-win-x64.zip" && (long)PropOf(infoMulti, "assetSize") == goodZip.Length, "多平台资产时选 Windows zip（不选 mac / linux）", (string)PropOf(infoMulti, "assetName"));
            Environment.SetEnvironmentVariable("ZHIXINGTAI_UPDATE_API", b + "/maconly");
            object infoMacOnly = CallStatic(upd, "Check");
            string errMacOnly = "";
            try { CallStatic(upd, "DownloadAndStage", infoMacOnly, (Action<int, string>)null); } catch (TargetInvocationException tie) { errMacOnly = tie.InnerException != null ? tie.InnerException.Message : tie.Message; }
            Check((string)PropOf(infoMacOnly, "assetName") == "" && errMacOnly.IndexOf("没有 zip 安装包") >= 0, "只有 mac zip 时拒绝升级（不给错平台安装包）", (string)PropOf(infoMacOnly, "assetName") + " | " + errMacOnly);

            Environment.SetEnvironmentVariable("ZHIXINGTAI_UPDATE_API", b + "/good");
            object info = CallStatic(upd, "Check");
            Check((bool)PropOf(info, "ok"), "Check 成功", (string)PropOf(info, "error"));
            Check((string)PropOf(info, "latest") == vGood, "Check 解析最新版本 " + vGood, (string)PropOf(info, "latest"));
            Check((bool)PropOf(info, "hasUpdate"), "Check 判断有新版本", "");
            Check((string)PropOf(info, "assetName") == "zhixingtai-" + vGood + "-win-x64.zip", "Check 优先选带版本号的 zip 资产（跳过 txt）", (string)PropOf(info, "assetName"));
            Check((long)PropOf(info, "assetSize") == goodZip.Length, "Check 带回安装包大小", PropOf(info, "assetSize").ToString());
            Check(((string)PropOf(info, "notes")).IndexOf("新功能") >= 0, "Check 带回更新说明", "");
            Check(((string)PropOf(info, "htmlUrl")).IndexOf("releases/tag/v" + vGood) >= 0, "Check 带回发布页地址", "");

            List<int> pcts = new List<int>();
            List<string> ptexts = new List<string>();
            string stage = (string)CallStatic(upd, "DownloadAndStage", info, (Action<int, string>)((p, t) => { pcts.Add(p); ptexts.Add(t); }));
            Check(!string.IsNullOrEmpty(stage) && Directory.Exists(stage), "DownloadAndStage 返回解压目录", stage ?? "");
            Check(File.Exists(Path.Combine(stage, "知行台.exe")), "解压出 知行台.exe", stage);
            Check(File.Exists(Path.Combine(stage, "app", "index.html")), "解压出 app/index.html", "");
            string exeText = File.ReadAllText(Path.Combine(stage, "知行台.exe"), Encoding.UTF8);
            Check(exeText.IndexOf("EXE-" + vGood) == 0, "exe 内容一致", exeText.Substring(0, Math.Min(20, exeText.Length)));
            Check(File.Exists(Path.Combine(stage, "mcp-stdio.ps1")), "其它脚本一并解压", "");
            Check(pcts.Count > 0 && pcts[pcts.Count - 1] == 100, "进度走到 100%", pcts.Count > 0 ? pcts[pcts.Count - 1].ToString() : "none");
            Check(ptexts[ptexts.Count - 1].IndexOf("校验通过") >= 0, "最后一条进度是校验通过", ptexts.Count > 0 ? ptexts[ptexts.Count - 1] : "");
            Check(!File.Exists(Path.Combine(Path.GetDirectoryName(stage), "evil.txt")), "正常包不会解出多余文件", "");

            Environment.SetEnvironmentVariable("ZHIXINGTAI_UPDATE_API", b + "/old");
            object infoOld = CallStatic(upd, "Check");
            Check((bool)PropOf(infoOld, "ok") && !(bool)PropOf(infoOld, "hasUpdate"), "同版本判定无需更新", (string)PropOf(infoOld, "error"));

            Environment.SetEnvironmentVariable("ZHIXINGTAI_UPDATE_API", b + "/missing");
            object info404 = CallStatic(upd, "Check");
            Check(!(bool)PropOf(info404, "ok") && ((string)PropOf(info404, "error")).IndexOf("404") >= 0, "404 给出明确错误", (string)PropOf(info404, "error"));

            Environment.SetEnvironmentVariable("ZHIXINGTAI_UPDATE_API", b + "/noasset");
            object infoNoAsset = CallStatic(upd, "Check");
            string errNoAsset = "";
            try { CallStatic(upd, "DownloadAndStage", infoNoAsset, (Action<int, string>)null); } catch (TargetInvocationException tie) { errNoAsset = tie.InnerException != null ? tie.InnerException.Message : tie.Message; }
            Check(errNoAsset.IndexOf("没有 zip 安装包") >= 0, "没有 zip 资产时拒绝升级", errNoAsset);

            Environment.SetEnvironmentVariable("ZHIXINGTAI_UPDATE_API", b + "/evil");
            object infoEvil = CallStatic(upd, "Check");
            string errEvil = "";
            try { CallStatic(upd, "DownloadAndStage", infoEvil, (Action<int, string>)null); } catch (TargetInvocationException tie) { errEvil = tie.InnerException != null ? tie.InnerException.Message : tie.Message; }
            Check(errEvil.IndexOf("必须是 https") >= 0, "非 https 下载地址被拦截", errEvil);

            Environment.SetEnvironmentVariable("ZHIXINGTAI_UPDATE_API", b + "/slip");
            object infoSlip = CallStatic(upd, "Check");
            string errSlip = "";
            try { CallStatic(upd, "DownloadAndStage", infoSlip, (Action<int, string>)null); } catch (TargetInvocationException tie) { errSlip = tie.InnerException != null ? tie.InnerException.Message : tie.Message; }
            Check(errSlip.IndexOf("不安全的路径") >= 0, "zip 路径穿越被拦截", errSlip);
            Check(!File.Exists(Path.Combine(Path.GetDirectoryName(Path.Combine(Path.GetTempPath(), "zxt-update", "stage-" + vSlip)), "evil.txt")), "穿越文件没有被写出", "");

            Environment.SetEnvironmentVariable("ZHIXINGTAI_UPDATE_API", b + "/folder");
            object infoFolder = CallStatic(upd, "Check");
            string stageFolder = (string)CallStatic(upd, "DownloadAndStage", infoFolder, (Action<int, string>)null);
            Check(File.Exists(Path.Combine(stageFolder, "知行台.exe")) && File.Exists(Path.Combine(stageFolder, "app", "index.html")), "带一层目录的安装包自动去壳", stageFolder ?? "");

            Environment.SetEnvironmentVariable("ZHIXINGTAI_UPDATE_API", b + "/noexe");
            object infoNoExe = CallStatic(upd, "Check");
            string errNoExe = "";
            try { CallStatic(upd, "DownloadAndStage", infoNoExe, (Action<int, string>)null); } catch (TargetInvocationException tie) { errNoExe = tie.InnerException != null ? tie.InnerException.Message : tie.Message; }
            Check(errNoExe.IndexOf("缺少 知行台.exe") >= 0, "缺 exe 的压缩包被拒绝", errNoExe);

            Environment.SetEnvironmentVariable("ZHIXINGTAI_UPDATE_API", b + "/corrupt");
            object infoCorrupt = CallStatic(upd, "Check");
            string errCorrupt = "";
            try { CallStatic(upd, "DownloadAndStage", infoCorrupt, (Action<int, string>)null); } catch (TargetInvocationException tie) { errCorrupt = tie.InnerException != null ? tie.InnerException.Message : tie.Message; }
            Check(errCorrupt.IndexOf("不是有效的 zip") >= 0, "坏 zip 给出明确错误", errCorrupt);

            stub.PutJson("/gone/releases/latest", "{\"tag_name\":\"v" + vGone + "\",\"body\":\"\",\"assets\":[{\"name\":\"z-" + vGone + ".zip\",\"url\":\"" + b + "/gone/assets/1\",\"browser_download_url\":\"" + b + "/gone/none.zip\",\"size\":999}]}");
            Environment.SetEnvironmentVariable("ZHIXINGTAI_UPDATE_API", b + "/gone");
            object infoGone = CallStatic(upd, "Check");
            string errGone = "";
            try { CallStatic(upd, "DownloadAndStage", infoGone, (Action<int, string>)null); } catch (TargetInvocationException tie) { errGone = tie.InnerException != null ? tie.InnerException.Message : tie.Message; }
            Check(errGone.IndexOf("404") >= 0, "安装包地址 404 给出明确错误", errGone);
        }
        finally
        {
            stub.Stop();
            Environment.SetEnvironmentVariable("ZHIXINGTAI_UPDATE_API", oldApi);
            try { string ud = Path.Combine(Path.GetTempPath(), "zxt-update"); if (Directory.Exists(ud)) Directory.Delete(ud, true); } catch { }
        }
    }

    /* ==== v5.92：ApplyScript 真实破坏性回滚实测（临时目录，绝不碰真实安装目录） ==== */
    static string ReadTextOrEmpty(string path)
    {
        try { return File.Exists(path) ? File.ReadAllText(path, Encoding.UTF8) : ""; } catch { return ""; }
    }

    static void TestUpdaterRollback(Type upd)
    {
        FieldInfo af = upd.GetField("ApplyScript", BindingFlags.NonPublic | BindingFlags.Static);
        string script = af == null ? null : (string)af.GetRawConstantValue();
        Check(script != null && script.IndexOf("ROLLBACK 已恢复") >= 0, "ApplyScript 反射可取", af == null ? "field missing" : "");
        if (script == null) return;
        string baseDir = Path.Combine(Path.GetTempPath(), "zxt-rollback-" + Guid.NewGuid().ToString("N"));
        try
        {
            /* 1) 破坏性失败：目标里 app\index.html 是目录，升级包里同名是文件 → robocopy 退出码 7（含 mismatch 位） */
            string failBase = Path.Combine(baseDir, "fail");
            string target = Path.Combine(failBase, "target");
            string stage = Path.Combine(failBase, "stage");
            string backup = Path.Combine(failBase, "backup");
            string log = Path.Combine(failBase, "update.log");
            Directory.CreateDirectory(Path.Combine(target, "app", "index.html"));
            Directory.CreateDirectory(Path.Combine(target, "legacy"));
            File.WriteAllText(Path.Combine(target, "app", "index.html", "old-index.txt"), "OLD-INDEX", Encoding.UTF8);
            File.WriteAllText(Path.Combine(target, "app", "keep.txt"), "OLD-KEEP", Encoding.UTF8);
            File.WriteAllText(Path.Combine(target, "legacy", "old.dll"), "OLD-DLL", Encoding.UTF8);
            Directory.CreateDirectory(Path.Combine(stage, "app"));
            Directory.CreateDirectory(Path.Combine(stage, "legacy"));
            File.WriteAllText(Path.Combine(stage, "app", "index.html"), "NEW-INDEX", Encoding.UTF8);
            File.WriteAllText(Path.Combine(stage, "app", "keep.txt"), "NEW-KEEP", Encoding.UTF8);
            File.WriteAllText(Path.Combine(stage, "app", "new-only.txt"), "NEW-ONLY", Encoding.UTF8);
            File.WriteAllText(Path.Combine(stage, "legacy", "old.dll"), "NEW-DLL", Encoding.UTF8);
            string ps1 = Path.Combine(failBase, "apply-update-test.ps1");
            File.WriteAllText(ps1, script, new UTF8Encoding(true));
            string args = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"" + ps1 + "\" -OldPid 0 -Stage \"" + stage + "\" -Target \"" + target + "\" -Backup \"" + backup + "\" -Exe \"" + Path.Combine(failBase, "no-such-exe.exe") + "\" -Log \"" + log + "\" -NewVersion \"9.9.9\"";
            ProcessStartInfo psi = new ProcessStartInfo("powershell.exe", args);
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.WindowStyle = ProcessWindowStyle.Hidden;
            System.Diagnostics.Stopwatch sw = System.Diagnostics.Stopwatch.StartNew();
            Process p = Process.Start(psi);
            bool exited = p.WaitForExit(90000);
            sw.Stop();
            if (!exited) { try { p.Kill(); } catch { } }
            Check(exited, "失败回滚脚本在 90 秒内结束", sw.ElapsedMilliseconds + " ms");
            string logText = ReadTextOrEmpty(log);
            Check(logText.IndexOf("FAIL 覆盖失败") >= 0, "真实覆盖失败被识别（robocopy 冲突不再被当成成功）", logText.Length > 180 ? logText.Substring(logText.Length - 180) : logText);
            Check(logText.IndexOf("ROLLBACK 已恢复到升级前版本") >= 0, "触发真实回滚并成功", "");
            Check(ReadTextOrEmpty(Path.Combine(target, "app", "keep.txt")) == "OLD-KEEP", "被覆盖的旧文件恢复为旧内容", ReadTextOrEmpty(Path.Combine(target, "app", "keep.txt")));
            Check(ReadTextOrEmpty(Path.Combine(target, "legacy", "old.dll")) == "OLD-DLL", "旧目录里的文件恢复为旧内容", ReadTextOrEmpty(Path.Combine(target, "legacy", "old.dll")));
            Check(ReadTextOrEmpty(Path.Combine(target, "app", "index.html", "old-index.txt")) == "OLD-INDEX" && Directory.Exists(Path.Combine(target, "app", "index.html")), "冲突的旧目录仍在且内容完好", "");
            Check(!File.Exists(Path.Combine(target, "app", "new-only.txt")), "回滚清掉了半途写入的新文件（/MIR 清理）", "");
            Check(File.Exists(Path.Combine(backup, "app", "keep.txt")) && File.Exists(Path.Combine(backup, "legacy", "old.dll")), "升级前已完整备份到 Backup", "");
            Check(logText.IndexOf("RESTART-FAIL") >= 0, "重启失败被记录且不影响回滚结果", "");

            /* 2) 正常升级成功：新文件覆盖、旧备份保留、不再误报 FAIL */
            string okBase = Path.Combine(baseDir, "ok");
            string t2 = Path.Combine(okBase, "target");
            string s2 = Path.Combine(okBase, "stage");
            string b2 = Path.Combine(okBase, "backup");
            string l2 = Path.Combine(okBase, "update.log");
            Directory.CreateDirectory(t2);
            Directory.CreateDirectory(s2);
            File.WriteAllText(Path.Combine(t2, "app.txt"), "OLD", Encoding.UTF8);
            File.WriteAllText(Path.Combine(s2, "app.txt"), "NEW", Encoding.UTF8);
            File.WriteAllText(Path.Combine(s2, "added.txt"), "ADDED", Encoding.UTF8);
            string ps2 = Path.Combine(okBase, "apply-update-test.ps1");
            File.WriteAllText(ps2, script, new UTF8Encoding(true));
            string args2 = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"" + ps2 + "\" -OldPid 0 -Stage \"" + s2 + "\" -Target \"" + t2 + "\" -Backup \"" + b2 + "\" -Exe \"" + Path.Combine(okBase, "no-such-exe.exe") + "\" -Log \"" + l2 + "\" -NewVersion \"9.9.9\"";
            ProcessStartInfo psi2 = new ProcessStartInfo("powershell.exe", args2);
            psi2.UseShellExecute = false;
            psi2.CreateNoWindow = true;
            psi2.WindowStyle = ProcessWindowStyle.Hidden;
            Process p2 = Process.Start(psi2);
            bool exited2 = p2.WaitForExit(30000);
            if (!exited2) { try { p2.Kill(); } catch { } }
            string log2 = ReadTextOrEmpty(l2);
            Check(exited2 && log2.IndexOf("OK 已升级到 v9.9.9") >= 0 && log2.IndexOf("FAIL 覆盖失败") < 0, "正常路径仍判定成功（exit 1/2/3 不被误判失败）", log2.Replace("\r", " ").Replace("\n", " / "));
            Check(ReadTextOrEmpty(Path.Combine(t2, "app.txt")) == "NEW" && ReadTextOrEmpty(Path.Combine(t2, "added.txt")) == "ADDED", "正常路径新文件覆盖到位", "");
            Check(ReadTextOrEmpty(Path.Combine(b2, "app.txt")) == "OLD", "正常路径也保留升级前备份", "");
        }
        finally
        {
            try { if (Directory.Exists(baseDir)) Directory.Delete(baseDir, true); } catch { }
        }
    }

    static void Main(string[] args)
    {
        string exe = args[0];
        string dataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Zhixingtai");
        string urlFile = Path.Combine(dataDir, "mcp-url.txt");
        auditFile = Path.Combine(dataDir, "mcp-audit.jsonl");
        string tokenFile = Path.Combine(dataDir, "mcp-token.txt");
        string urlBak = File.Exists(urlFile) ? File.ReadAllText(urlFile) : null;
        string auditBak = File.Exists(auditFile) ? File.ReadAllText(auditFile) : null;
        string tokenBak = File.Exists(tokenFile) ? File.ReadAllText(tokenFile) : null;

        Assembly asm = Assembly.LoadFrom(exe);
        srvType = asm.GetType("Zhixingtai.LocalServer");
        srvObj = Activator.CreateInstance(srvType, new object[] { Path.GetTempPath() });
        srvType.GetField("AppBridge").SetValue(srvObj, (Func<string, string, string>)FakeBridge);
        port = (int)srvType.GetMethod("Start").Invoke(srvObj, null);
        token = (string)srvType.GetProperty("McpToken").GetValue(srvObj, null);
        Console.WriteLine("RestLab port=" + port + " tokenLen=" + token.Length);
        try { Run(); }
        finally
        {
            try { srvType.GetMethod("Stop").Invoke(srvObj, null); } catch { }
            try { if (urlBak != null) File.WriteAllText(urlFile, urlBak, new UTF8Encoding(false)); } catch { }
            try { if (tokenBak != null) File.WriteAllText(tokenFile, tokenBak, new UTF8Encoding(false)); } catch { }
            try { if (auditBak != null) File.WriteAllText(auditFile, auditBak, new UTF8Encoding(false)); else if (File.Exists(auditFile)) File.Delete(auditFile); } catch { }
        }
        Console.WriteLine(fail == 0 ? "ALL PASS" : ("FAILED " + fail));
        Environment.Exit(fail == 0 ? 0 : 1);
    }
}