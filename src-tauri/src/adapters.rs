pub fn home(platform: &str) -> Option<&'static str> {
    match platform {
        "xiaohongshu" => Some("https://creator.xiaohongshu.com/new/home"),
        "douyin" => Some("https://creator.douyin.com/"),
        "bilibili" => Some("https://member.bilibili.com/platform/home"),
        _ => None,
    }
}

pub fn allowed(platform: &str, url: &tauri::Url) -> bool {
    if url.scheme()!="https" { return false; }
    match platform {
        "xiaohongshu" => matches!(url.host_str(),Some("creator.xiaohongshu.com"|"www.xiaohongshu.com"|"customer.xiaohongshu.com")),
        "douyin" => matches!(url.host_str(),Some("creator.douyin.com"|"www.douyin.com"|"sso.douyin.com"|"passport.douyin.com")),
        "bilibili" => matches!(url.host_str(),Some("member.bilibili.com"|"passport.bilibili.com"|"www.bilibili.com")),
        _ => false,
    }
}

pub fn data_host(platform: &str) -> Option<&'static str> {
    match platform {"xiaohongshu"=>Some("creator.xiaohongshu.com"),"douyin"=>Some("creator.douyin.com"),"bilibili"=>Some("member.bilibili.com"),_=>None}
}

// Login can land on the public site. Returning to the creator page is only a
// navigation attempt; visible backend markers must still confirm authentication.
pub fn login_return(platform: &str, url: &tauri::Url) -> Option<&'static str> {
    if platform=="bilibili" && url.scheme()=="https" && url.host_str()==Some("www.bilibili.com") && url.username().is_empty() && url.password().is_none() {
        home(platform)
    } else { None }
}

pub fn stages(platform: &str) -> Vec<(&'static str,&'static str,&'static str)> {
    match platform {
        "xiaohongshu"=>vec![
            ("account","账号概览","https://creator.xiaohongshu.com/statistics/account/v2"),
            ("notes","内容分析","https://creator.xiaohongshu.com/statistics/data-analysis"),
            ("fans","粉丝数据","https://creator.xiaohongshu.com/statistics/fans-data"),
            ("content","笔记数量","https://creator.xiaohongshu.com/new/note-manager"),
        ],
        "douyin"=>vec![("account","作品汇总数据","https://creator.douyin.com/creator-micro/data-center/operation"),("fans","粉丝数据","https://creator.douyin.com/creator-micro/data-center/operation"),("content","作品数量","https://creator.douyin.com/creator-micro/content/manage")],
        "bilibili"=>vec![("account","账号数据","https://member.bilibili.com/platform/data-up/video"),("fans","粉丝分析","https://member.bilibili.com/platform/data-up/video?tab=audience"),("content","稿件数量","https://member.bilibili.com/platform/upload-manager/article")],
        _=>vec![],
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn platform_navigation_and_data_sources_are_isolated() {
        for platform in ["xiaohongshu","douyin","bilibili"] {
            assert!(allowed(platform,&home(platform).unwrap().parse().unwrap()));
            assert!(!allowed(platform,&"https://creator.douyin.com.evil.test/".parse().unwrap()));
            assert!(!allowed(platform,&"http://creator.douyin.com/".parse().unwrap()));
            assert!(!stages(platform).is_empty());
        }
        assert!(!allowed("bilibili",&home("douyin").unwrap().parse().unwrap()));
        assert!(home("weibo").is_none());
    }
    #[test]
    fn login_return_is_bounded_to_the_exact_official_public_host() {
        assert_eq!(login_return("bilibili",&"https://www.bilibili.com/".parse().unwrap()),home("bilibili"));
        for url in ["https://passport.bilibili.com/login","https://member.bilibili.com/platform/home","https://www.bilibili.com.evil.test/","http://www.bilibili.com/","https://user@www.bilibili.com/"] {
            assert!(login_return("bilibili",&url.parse().unwrap()).is_none());
        }
        assert!(login_return("douyin",&"https://www.bilibili.com/".parse().unwrap()).is_none());
    }
}
