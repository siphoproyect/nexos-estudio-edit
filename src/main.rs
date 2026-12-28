use std::path::PathBuf;
#[allow(dead_code)]
mod claude;
#[allow(dead_code)]
mod dirs;
fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let dirs = dirs::AppDirs::under(&PathBuf::from(r"C:\datos"));
    let app = claude::app();
    println!("app: {app:?} conectado: {:?}", claude::connected(&dirs));
    match args[0].as_str() {
        "app" => {}
        "ofrecer" => println!("{:?}", claude::offer_connector(&dirs, &app.expect("Claude"))),
        "enlace" => println!("{}", claude::chat_link(&args[1])),
        "lado" => claude::beside(args[1].parse().expect("una ventana")),
        otro => panic!("{otro}?"),
    }
}
